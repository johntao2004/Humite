import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import {
  bindRecoveryEmailViaSmtp,
  completeInlineLogin2faEnrollment,
  configureMockMail,
  createActivatedUser,
  enrollAndConfirm2fa,
  ensureOwnerSession,
  loginWith2fa,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  setPasswordPolicy,
  setVaultPermission,
  setVaultPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer, extractRecoveryToken } from '../lib/mock-smtp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

describe('Tier 3 — Cross-Feature Pairwise Combinations (14 cases)', () => {
  before(async () => {
    baseUrl = target.baseUrl;
    assert.ok(baseUrl, 'HUMITE_E2E_BASE_URL must be set (or run via tests/e2e-2fa/run.mjs)');
    smtp = new MockSmtpServer();
    await smtp.start('127.0.0.1', 0);
    owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);
  });

  after(async () => {
    if (owner?.client && smtp?.port) {
      await resetGlobalPoliciesToBaseline(owner.client, smtp.port).catch(() => {});
    }
    if (smtp) {
      await smtp.stop();
    }
  });

  test('T3-01: Profile 2FA bind while Vault OFF does not auto-grant Vault step-up when Vault enabled', async () => {
    await setVaultPolicy(owner.client, false);
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_01') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setVaultPolicy(owner.client, true);
    try {
      const status = await member.client.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);
      assert.equal(status.json.verified, false);

      assertProblem(await member.client.post('/api/v1/vault/key/open', {}), 403, 'TWO_FACTOR_REQUIRED');

      const { code } = await bound.totp.nextCode();
      const verify = await member.client.post('/api/v1/auth/two-factor/verify', { code, recovery: false });
      assertStatus(verify, 200);
      assert.equal(verify.json.verified, true);
      assertStatus(await member.client.post('/api/v1/vault/key/open', {}), 200);
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T3-02: Login 2FA verification does not auto-grant Vault step-up when both policies ON', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_02') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setVaultPolicy(owner.client, true);
    await setLogin2faPolicy(owner.client, true);
    try {
      const { client } = await loginWith2fa(baseUrl, member.username, member.password, bound.totp);
      const status = await client.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);
      assert.equal(status.json.verified, false);

      assertProblem(await client.post('/api/v1/vault/key/open', {}), 403, 'TWO_FACTOR_REQUIRED');

      const { code } = await bound.totp.nextCode();
      assertStatus(await client.post('/api/v1/auth/two-factor/verify', { code, recovery: false }), 200);
      assertStatus(await client.post('/api/v1/vault/key/open', {}), 200);
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T3-03: Inline login 2FA enrollment persists bound status to profile and subsequent login requires verify', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_03') });
    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const s1 = await client.post('/api/v1/auth/login', { username: member.username, password: member.password });
      assertStatus(s1, 200);
      const enrolled = await completeInlineLogin2faEnrollment(client, s1.json);

      const status = await client.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);

      assertStatus(await client.post('/api/v1/auth/logout', {}), 200);

      const nextClient = new HttpClient(baseUrl);
      await nextClient.refreshCsrf();
      const s2 = await nextClient.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(s2, 200);
      assert.equal(s2.json.requiresTwoFactor, true);
      assert.equal(s2.json.bound, true);
      assert.equal(s2.json.enrollmentRequired, false);

      const { code } = await enrolled.totp.nextCode();
      assertStatus(
        await nextClient.post('/api/v1/auth/login/two-factor/verify', { code, recovery: false }),
        200,
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T3-04: Email-less 2FA password reset revokes active session A and requires new password + 2FA', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_04') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const { client: sessionA } = await loginWith2fa(baseUrl, member.username, member.password, bound.totp);
      assertStatus(await sessionA.get('/api/v1/auth/session'), 200);

      // Session B resets password via 2FA
      const newPassword = 'RevokeSessionA!2026';
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: (await bound.totp.nextCode()).code,
          recovery: false,
          newPassword,
        }),
        204,
      );

      // Session A is revoked
      assertProblem(await sessionA.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');

      // Old password fails
      const badLogin = new HttpClient(baseUrl);
      await badLogin.refreshCsrf();
      assertProblem(
        await badLogin.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        401,
        'BAD_CREDENTIALS',
      );

      // New password + Login 2FA succeeds
      const { client: sessionC } = await loginWith2fa(baseUrl, member.username, newPassword, bound.totp);
      assertStatus(await sessionC.get('/api/v1/auth/session'), 200);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T3-05: Disabling Login 2FA restores direct login while preserving user 2FA binding', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_05') });
    await setLogin2faPolicy(owner.client, true);
    let enrolled;
    try {
      const login1 = new HttpClient(baseUrl);
      await login1.refreshCsrf();
      const s1 = await login1.post('/api/v1/auth/login', { username: member.username, password: member.password });
      assertStatus(s1, 200);
      enrolled = await completeInlineLogin2faEnrollment(login1, s1.json);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }

    // Now Login 2FA is OFF: user logs in directly with username+password
    const direct = new HttpClient(baseUrl);
    await direct.refreshCsrf();
    const res = await direct.post('/api/v1/auth/login', { username: member.username, password: member.password });
    assertStatus(res, 200);
    assert.equal(res.json.username, member.username);
    assert.equal(res.json.requiresTwoFactor, undefined);

    // 2FA binding remains intact for profile and vault
    await setVaultPolicy(owner.client, true);
    try {
      const status = await direct.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);
      const { code } = await enrolled.totp.nextCode();
      assertStatus(await direct.post('/api/v1/auth/two-factor/verify', { code, recovery: false }), 200);
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T3-06: Mail enabled: email-bound user blocked from 2FA reset (uses email), email-less user uses 2FA reset', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const userA = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_06_a') });
      const boundA = await enrollAndConfirm2fa(userA.client, userA.password);
      const emailA = `${userA.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(userA.client, smtp, emailA, userA.password);

      const userB = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_06_b') });
      const boundB = await enrollAndConfirm2fa(userB.client, userB.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();

      // User A blocked from 2FA reset because email is bound while mail enabled
      assertProblem(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: userA.username,
          code: (await boundA.totp.nextCode()).code,
          recovery: false,
          newPassword: 'BlockedForUserA!2026',
        }),
        [400, 401, 403],
      );

      // User A resets via email link
      const countBefore = smtp.messages.length;
      assertStatus(await anon.post('/api/v1/auth/recovery/request', { email: emailA }), 200);
      const msg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore && m.rcptTo.includes(emailA) && Boolean(extractRecoveryToken(m, 'reset')),
      );
      const resetToken = extractRecoveryToken(msg, 'reset');
      assertStatus(
        await anon.post('/api/v1/auth/recovery/reset', { token: resetToken, password: 'EmailResetA!2026' }),
        200,
      );

      // User B succeeds via 2FA reset
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: userB.username,
          code: (await boundB.totp.nextCode()).code,
          recovery: false,
          newPassword: 'TwoFaResetB!2026',
        }),
        204,
      );
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T3-07: Member with vault.use revoked still binds 2FA, logs in with 2FA, and resets via 2FA while Vault returns 403', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    await setVaultPermission(owner.client, 'MEMBER', false);
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_07') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      assertProblem(await member.client.post('/api/v1/vault/key/open', {}), 403, 'PERMISSION_DENIED');

      await setLogin2faPolicy(owner.client, true);
      const { client } = await loginWith2fa(baseUrl, member.username, member.password, bound.totp);
      assertStatus(await client.get('/api/v1/auth/session'), 200);
      assertProblem(await client.get('/api/v1/vault/objects'), 403, 'PERMISSION_DENIED');

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: (await bound.totp.nextCode()).code,
          recovery: false,
          newPassword: 'NoVaultAllFlow!2026',
        }),
        204,
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPolicy(owner.client, false);
      await setVaultPermission(owner.client, 'MEMBER', true);
    }
  });

  test('T3-08: mustChangePassword + Login 2FA inline enroll enforces 428 until password changed', async () => {
    const username = uniqueUsername('t3_08');
    const created = await owner.client.post('/api/v1/users', {
      username,
      displayName: 'Temp Forced User',
      role: 'MEMBER',
    });
    assertStatus(created, 200);
    const { temporaryPassword } = created.json;

    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const s1 = await client.post('/api/v1/auth/login', { username, password: temporaryPassword });
      assertStatus(s1, 200);
      const enrolled = await completeInlineLogin2faEnrollment(client, s1.json);
      assert.equal(enrolled.user.mustChangePassword, true);

      // Non-allowlisted routes must return 428 PASSWORD_CHANGE_REQUIRED
      assertProblem(await client.get('/api/v1/books'), 428, 'PASSWORD_CHANGE_REQUIRED');

      const permPass = 'PermanentPass!2026';
      const pwdRes = await client.put('/api/v1/auth/password', {
        currentPassword: temporaryPassword,
        newPassword: permPass,
      });
      assertStatus(pwdRes, 200);
      assert.equal(pwdRes.json.mustChangePassword, false);

      assertStatus(await client.get('/api/v1/books'), 200);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T3-09: Single-use recovery code pool shared cleanly across Login 2FA, 2FA Reset, and Vault', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_09') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);
    const [code1, code2, code3] = bound.recoveryCodes;

    await setLogin2faPolicy(owner.client, true);
    await setVaultPolicy(owner.client, true);
    try {
      // Code #1 used in Login 2FA
      const { client } = await loginWith2fa(baseUrl, member.username, member.password, code1, { recovery: true });
      assertStatus(await client.get('/api/v1/auth/session'), 200);

      // Code #1 cannot be reused in Vault or 2FA reset
      assertProblem(
        await client.post('/api/v1/auth/two-factor/verify', { code: code1, recovery: true }),
        400,
        'TWO_FACTOR_INVALID',
      );
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertProblem(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: code1,
          recovery: true,
          newPassword: 'ShouldFail1!2026',
        }),
        [400, 401],
      );

      // Code #2 used in 2FA password reset
      const pass2 = 'PoolResetTwo!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: code2,
          recovery: true,
          newPassword: pass2,
        }),
        204,
      );

      // Log in with TOTP, verify Code #2 fails in Vault, Code #3 works in Vault
      const { client: client2 } = await loginWith2fa(baseUrl, member.username, pass2, bound.totp);
      assertProblem(
        await client2.post('/api/v1/auth/two-factor/verify', { code: code2, recovery: true }),
        400,
        'TWO_FACTOR_INVALID',
      );
      const v3 = await client2.post('/api/v1/auth/two-factor/verify', { code: code3, recovery: true });
      assertStatus(v3, 200);
      assert.equal(v3.json.verified, true);
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T3-10: 2FA reset/rebind invalidates Vault grant and old codes for both Login 2FA and Vault', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_10') });
    const first = await enrollAndConfirm2fa(member.client, member.password);

    await setVaultPolicy(owner.client, true);
    await setLogin2faPolicy(owner.client, true);
    try {
      // Verify Vault with first secret
      assertStatus(
        await member.client.post('/api/v1/auth/two-factor/verify', {
          code: (await first.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );

      // Reset & rebind on profile
      assertStatus(
        await member.client.post('/api/v1/auth/two-factor/reset', {
          password: member.password,
          code: (await first.totp.nextCode()).code,
          recovery: false,
        }),
        204,
      );
      assertProblem(
        await member.client.get('/api/v1/vault/config'),
        403,
        ['TWO_FACTOR_REQUIRED', 'TWO_FACTOR_SETUP_REQUIRED'],
      );

      const second = await enrollAndConfirm2fa(member.client, member.password);

      // Old recovery code & old TOTP fail on Login 2FA
      const loginTry = new HttpClient(baseUrl);
      await loginTry.refreshCsrf();
      assertStatus(
        await loginTry.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        200,
      );
      assertProblem(
        await loginTry.post('/api/v1/auth/login/two-factor/verify', {
          code: first.recoveryCodes[0],
          recovery: true,
        }),
        [400, 401],
      );
      assertProblem(
        await loginTry.post('/api/v1/auth/login/two-factor/verify', {
          code: (await first.totp.nextCode()).code,
          recovery: false,
        }),
        [400, 401],
      );

      // New TOTP succeeds on Login 2FA and Vault
      assertStatus(
        await loginTry.post('/api/v1/auth/login/two-factor/verify', {
          code: (await second.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );
      assertStatus(
        await loginTry.post('/api/v1/auth/two-factor/verify', {
          code: (await second.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T3-11: Strict PasswordPolicy enforced on email-less 2FA password reset', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    await setPasswordPolicy(owner.client, {
      minLength: 12,
      requireUppercase: true,
      requireLowercase: true,
      requireDigit: true,
      requireSpecial: true,
    });
    try {
      const member = await createActivatedUser(owner.client, {
        role: 'MEMBER',
        username: uniqueUsername('t3_11'),
        password: 'StrictInitial!123',
      });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertProblem(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: (await bound.totp.nextCode()).code,
          recovery: false,
          newPassword: 'weakpass',
        }),
        400,
        'PASSWORD_POLICY_VIOLATION',
      );

      const compliant = 'StrictReset!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: (await bound.totp.nextCode()).code,
          recovery: false,
          newPassword: compliant,
        }),
        204,
      );

      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(await login.post('/api/v1/auth/login', { username: member.username, password: compliant }), 200);
    } finally {
      await setPasswordPolicy(owner.client);
    }
  });

  test('T3-12: Unbinding 2FA via profile reset removes eligibility for email-less 2FA password reset', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_12') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    assertStatus(
      await member.client.post('/api/v1/auth/two-factor/reset', {
        password: member.password,
        code: (await bound.totp.nextCode()).code,
        recovery: false,
      }),
      204,
    );

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const res = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: (await bound.totp.nextCode()).code,
      recovery: false,
      newPassword: 'AfterUnbind!2026',
    });
    assertProblem(res, [400, 401]);
  });

  test('T3-13: X-Humite-Locale and CSRF rotation stay consistent across 2-step Login 2FA and preferences', async () => {
    const member = await createActivatedUser(owner.client, {
      role: 'MEMBER',
      username: uniqueUsername('t3_13'),
      locale: 'en',
    });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl, { locale: 'en' });
      await client.refreshCsrf();
      assertStatus(await client.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);

      // Verify localized Chinese error on wrong code when X-Humite-Locale is zh-CN
      client.setLocale('zh-CN');
      const zhErr = await client.post('/api/v1/auth/login/two-factor/verify', {
        code: bound.totp.wrongCode(),
        recovery: false,
      });
      const problem = assertProblem(zhErr, [400, 401]);
      assert.ok(/[\u4e00-\u9fff]/.test(problem.detail), `Expected localized zh-CN detail, got: ${problem.detail}`);

      // Complete verify and test CSRF rotation works immediately for PUT /auth/preferences
      const { code } = await bound.totp.nextCode();
      assertStatus(await client.post('/api/v1/auth/login/two-factor/verify', { code, recovery: false }), 200);

      const prefRes = await client.put('/api/v1/auth/preferences', { preferredLanguage: 'zh-CN' });
      assertStatus(prefRes, 200);
      assert.equal(prefRes.json.preferredLanguage, 'zh-CN');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T3-14: Vault disabled + Login 2FA enabled allows account 2FA, login 2FA, and 2FA reset while Vault stays disabled', async () => {
    await setVaultPolicy(owner.client, false);
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    await setLogin2faPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t3_14') });
      assert.ok(member.totp, 'Inline enrollment succeeded during createActivatedUser');

      assertProblem(await member.client.post('/api/v1/vault/key/open', {}), 403, 'VAULT_DISABLED');

      const { client } = await loginWith2fa(baseUrl, member.username, member.password, member.totp);
      assertProblem(await client.get('/api/v1/vault/objects'), 403, 'VAULT_DISABLED');

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: member.username,
          code: (await member.totp.nextCode()).code,
          recovery: false,
          newPassword: 'VaultOffLoginOn!2026',
        }),
        204,
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });
});
