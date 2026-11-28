import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import {
  bindRecoveryEmailViaSmtp,
  configureMockMail,
  createActivatedUser,
  enrollAndConfirm2fa,
  ensureOwnerSession,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  setPasswordPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer, extractRecoveryToken } from '../lib/mock-smtp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

// Isolated JVM boot group: max 3 failed 2fa-reset-ip attempts (T2-C4) and 3 recovery:request-ip calls (T2-D1, T2-D3, T2-D4).
describe('Tier 2 Part 2 — Recovery, Policy & Login Boundaries (17 cases)', () => {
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

  // =========================================================================
  // Area C Boundaries Part 2 (C4..C5) — 2 Tests
  // =========================================================================

  test('T2-C4: Unknown, unbound, or disabled user rejected on /auth/recovery/two-factor/reset without enumeration', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const unbound = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c4_unb') });
    const disabled = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c4_dis') });
    const disabledBound = await enrollAndConfirm2fa(disabled.client, disabled.password);
    assertStatus(await owner.client.patch(`/api/v1/users/${disabled.id}/status`, {}), 200, 'T2-C4 disable user');

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    const rUnknown = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: uniqueUsername('t2c4_ghost'),
      code: '123456',
      recovery: false,
      newPassword: 'ChangedPass!2026',
    });
    const rUnbound = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: unbound.username,
      code: '123456',
      recovery: false,
      newPassword: 'ChangedPass!2026',
    });
    const rDisabled = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: disabled.username,
      code: (await disabledBound.totp.nextCode()).code,
      recovery: false,
      newPassword: 'ChangedPass!2026',
    });

    const pUnknown = assertProblem(rUnknown, [400, 401], null, 'T2-C4 unknown user');
    const pUnbound = assertProblem(rUnbound, [400, 401], null, 'T2-C4 unbound user');
    const pDisabled = assertProblem(rDisabled, [400, 401], null, 'T2-C4 disabled user');

    assert.equal(pUnknown.status, pUnbound.status, 'Non-enumerating status for unknown vs unbound');
    assert.equal(pUnknown.code, pUnbound.code, 'Non-enumerating error code for unknown vs unbound');
    assert.equal(pUnknown.code, pDisabled.code, 'Non-enumerating error code for unknown vs disabled');
  });

  test('T2-C5: Password policy violation rejected on /auth/recovery/two-factor/reset; password unchanged', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    await setPasswordPolicy(owner.client, {
      minLength: 10,
      requireUppercase: true,
      requireLowercase: true,
      requireDigit: true,
      requireSpecial: false,
    });
    try {
      const member = await createActivatedUser(owner.client, {
        role: 'MEMBER',
        username: uniqueUsername('t2c5'),
        password: 'ValidLong1234',
      });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const { code } = await bound.totp.nextCode();

      const weakRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code,
        recovery: false,
        newPassword: 'short',
      });
      assertProblem(weakRes, 400, ['PASSWORD_POLICY_VIOLATION', 'VALIDATION_FAILED'], 'T2-C5 weak password rejected');

      // Over 64 chars
      const overMax = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: (await bound.totp.nextCode()).code,
        recovery: false,
        newPassword: 'A'.repeat(65),
      });
      assertProblem(overMax, 400, ['PASSWORD_POLICY_VIOLATION', 'VALIDATION_FAILED'], 'T2-C5 >64 char rejected');

      // Original password unchanged
      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(
        await login.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        200,
        'T2-C5 original password unchanged',
      );
    } finally {
      await setPasswordPolicy(owner.client);
    }
  });

  // =========================================================================
  // Area D Boundaries (Email Recovery Compatibility, D1..D4) — 4 Tests
  // =========================================================================

  test('T2-D1: Mail disabled -> POST /api/v1/auth/recovery/request returns 400 MAIL_DISABLED', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const res = await anon.post('/api/v1/auth/recovery/request', { email: 'someone@humite.local' });
    assertProblem(res, 400, 'MAIL_DISABLED', 'T2-D1 mail disabled');
  });

  test('T2-D2: Tampered, malformed, or wrong-purpose email token rejected with 400 RECOVERY_LINK_INVALID', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2d2') });
      const email = `${member.username}@humite.local`;

      // Request bind token and try submitting it to /recovery/reset (wrong purpose)
      const countBefore = smtp.messages.length;
      assertStatus(
        await member.client.post('/api/v1/auth/recovery-email', { email, password: member.password }),
        200,
      );
      const msg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore && m.rcptTo.includes(email) && Boolean(extractRecoveryToken(m, 'bind')),
      );
      const bindToken = extractRecoveryToken(msg, 'bind');
      assert.ok(bindToken);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();

      assertProblem(
        await anon.post('/api/v1/auth/recovery/reset', { token: bindToken, password: 'WrongPurpose!2026' }),
        400,
        'RECOVERY_LINK_INVALID',
        'T2-D2 bind token rejected on /recovery/reset',
      );
      assertProblem(
        await anon.post('/api/v1/auth/recovery/verify', { token: 'too-short' }),
        400,
        'RECOVERY_LINK_INVALID',
        'T2-D2 short token rejected',
      );
      assertProblem(
        await anon.post('/api/v1/auth/recovery/verify', { token: 'A'.repeat(43) }),
        400,
        'RECOVERY_LINK_INVALID',
        'T2-D2 tampered 43-char token rejected',
      );
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T2-D3: Replaying consumed email reset token fails with 400 RECOVERY_LINK_INVALID', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2d3') });
      const email = `${member.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(member.client, smtp, email, member.password);

      const countBefore = smtp.messages.length;
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(await anon.post('/api/v1/auth/recovery/request', { email }), 200);
      const msg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore && m.rcptTo.includes(email) && Boolean(extractRecoveryToken(m, 'reset')),
      );
      const resetToken = extractRecoveryToken(msg, 'reset');

      assertStatus(
        await anon.post('/api/v1/auth/recovery/reset', { token: resetToken, password: 'EmailResetOnce!2026' }),
        200,
        'T2-D3 first reset consume',
      );

      const replay = await anon.post('/api/v1/auth/recovery/reset', {
        token: resetToken,
        password: 'EmailResetTwice!2026',
      });
      assertProblem(replay, 400, 'RECOVERY_LINK_INVALID', 'T2-D3 replayed reset token rejected');
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T2-D4: Changing password invalidates prior pending email reset token', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2d4') });
      const email = `${member.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(member.client, smtp, email, member.password);

      const countBefore = smtp.messages.length;
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(await anon.post('/api/v1/auth/recovery/request', { email }), 200);
      const msg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore && m.rcptTo.includes(email) && Boolean(extractRecoveryToken(m, 'reset')),
      );
      const staleResetToken = extractRecoveryToken(msg, 'reset');

      // User changes password via authenticated /auth/password
      const changedPass = 'UserChangedPass!2026';
      assertStatus(
        await member.client.put('/api/v1/auth/password', {
          currentPassword: member.password,
          newPassword: changedPass,
        }),
        200,
        'T2-D4 direct password change',
      );

      // Old email reset token must now be invalid
      const useStale = await anon.post('/api/v1/auth/recovery/reset', {
        token: staleResetToken,
        password: 'StaleAttempt!2026',
      });
      assertProblem(useStale, 400, 'RECOVERY_LINK_INVALID', 'T2-D4 password change invalidated reset token');
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  // =========================================================================
  // Area E Boundaries (Admin Login-2FA Policy) — 4 Tests (+ T2-E3 in unconfigured-key.test.mjs)
  // =========================================================================

  test('T2-E1: ADMIN/MEMBER forbidden from PUT login-two-factor-policy; MEMBER forbidden from GET', async () => {
    const admin = await createActivatedUser(owner.client, { role: 'ADMIN', username: uniqueUsername('t2e1_adm') });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2e1_mem') });

    const adminPut = await admin.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: true,
      revision: 0,
    });
    assertProblem(adminPut, 403, ['OWNER_REQUIRED', 'PERMISSION_DENIED', 'ACCESS_DENIED'], 'T2-E1 ADMIN PUT forbidden');

    const memberGet = await member.client.get('/api/v1/users/login-two-factor-policy');
    assertProblem(memberGet, 403, ['PERMISSION_DENIED', 'ACCESS_DENIED'], 'T2-E1 MEMBER GET forbidden');

    const memberPut = await member.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: true,
      revision: 0,
    });
    assertProblem(memberPut, 403, ['PERMISSION_DENIED', 'ACCESS_DENIED'], 'T2-E1 MEMBER PUT forbidden');
  });

  test('T2-E2: Unauthenticated GET/PUT /api/v1/users/login-two-factor-policy returns 401 AUTH_REQUIRED', async () => {
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    assertProblem(
      await anon.get('/api/v1/users/login-two-factor-policy'),
      401,
      'AUTH_REQUIRED',
      'T2-E2 unauthenticated GET',
    );
    assertProblem(
      await anon.put('/api/v1/users/login-two-factor-policy', { enabled: true, revision: 0 }),
      401,
      'AUTH_REQUIRED',
      'T2-E2 unauthenticated PUT',
    );
  });

  test('T2-E4: Stale optimistic revision on PUT /api/v1/users/login-two-factor-policy returns 409', async () => {
    const current = await owner.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(current, 200);

    // Advance revision once
    const updated = await owner.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: !current.json.enabled,
      revision: current.json.revision,
    });
    assertStatus(updated, 200);

    try {
      // Send stale revision
      const stale = await owner.client.put('/api/v1/users/login-two-factor-policy', {
        enabled: current.json.enabled,
        revision: current.json.revision,
      });
      assertProblem(stale, 409, null, 'T2-E4 stale revision 409');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-E5: Missing X-XSRF-TOKEN returns 403 and spoofed X-Forwarded-For does not bypass rate limit', async () => {
    // 1. Missing CSRF header on mutating policy update
    const noCsrfRes = await owner.client.rawRequest('PUT', '/api/v1/users/login-two-factor-policy', {
      autoCsrf: false,
      body: { enabled: true, revision: 0 },
    });
    assertProblem(noCsrfRes, 403, null, 'T2-E5 missing X-XSRF-TOKEN rejected with 403');

    // 2. Spoofed X-Forwarded-For must NOT bypass LoginRateLimiter
    const victim = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2e5') });
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    for (let i = 0; i < 8; i += 1) {
      const fail = await anon.post(
        '/api/v1/auth/login',
        { username: victim.username, password: 'WrongPassword!1' },
        { headers: { 'X-Forwarded-For': `198.51.100.${10 + i}` } },
      );
      assertProblem(fail, 401, 'BAD_CREDENTIALS', `T2-E5 fail #${i + 1}`);
    }

    const ninth = await anon.post(
      '/api/v1/auth/login',
      { username: victim.username, password: victim.password },
      { headers: { 'X-Forwarded-For': '203.0.113.99' } },
    );
    assertProblem(ninth, 429, 'LOGIN_RATE_LIMITED', 'T2-E5 spoofed X-Forwarded-For still rate limited');
  });

  // =========================================================================
  // Area F Boundaries (Login 2FA Enforcement & Session Isolation) — 7 Tests
  // =========================================================================

  test('T2-F1: Pending-2FA session cannot access protected endpoints (401 AUTH_REQUIRED)', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f1') });
    await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const pending = new HttpClient(baseUrl);
      await pending.refreshCsrf();
      const step1 = await pending.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(step1, 200);
      assert.equal(step1.json.requiresTwoFactor, true);

      assertProblem(await pending.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED', 'T2-F1 /auth/session');
      assertProblem(await pending.get('/api/v1/books'), 401, 'AUTH_REQUIRED', 'T2-F1 /books');
      assertProblem(await pending.get('/api/v1/users'), 401, 'AUTH_REQUIRED', 'T2-F1 /users');
      assertProblem(await pending.get('/api/v1/auth/two-factor/status'), 401, 'AUTH_REQUIRED', 'T2-F1 /two-factor/status');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-F2: Login 2FA verify/enrollment/confirm rejected without active PendingTwoFactorLogin session', async () => {
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    assertProblem(
      await anon.post('/api/v1/auth/login/two-factor/verify', { code: '123456', recovery: false }),
      [400, 401, 403],
      null,
      'T2-F2 verify without pending session',
    );
    assertProblem(
      await anon.post('/api/v1/auth/login/two-factor/enrollment', {}),
      [400, 401, 403],
      null,
      'T2-F2 enrollment without pending session',
    );
    assertProblem(
      await anon.post('/api/v1/auth/login/two-factor/confirm', { id: crypto.randomUUID(), code: '123456' }),
      [400, 401, 403],
      null,
      'T2-F2 confirm without pending session',
    );
    assertProblem(await anon.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
  });

  test('T2-F3: Bound pending session cannot call enrollment/confirm; unbound pending session cannot call verify', async () => {
    const boundUser = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f3_b') });
    await enrollAndConfirm2fa(boundUser.client, boundUser.password);
    const unboundUser = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f3_u') });

    await setLogin2faPolicy(owner.client, true);
    try {
      const boundClient = new HttpClient(baseUrl);
      await boundClient.refreshCsrf();
      const s1Bound = await boundClient.post('/api/v1/auth/login', {
        username: boundUser.username,
        password: boundUser.password,
      });
      assertStatus(s1Bound, 200);
      assert.equal(s1Bound.json.bound, true);

      assertProblem(
        await boundClient.post('/api/v1/auth/login/two-factor/enrollment', {}),
        [400, 403, 409],
        null,
        'T2-F3 bound pending cannot call enrollment',
      );
      assertProblem(
        await boundClient.post('/api/v1/auth/login/two-factor/confirm', { id: crypto.randomUUID(), code: '123456' }),
        [400, 403, 409],
        null,
        'T2-F3 bound pending cannot call confirm',
      );

      const unboundClient = new HttpClient(baseUrl);
      await unboundClient.refreshCsrf();
      const s1Unbound = await unboundClient.post('/api/v1/auth/login', {
        username: unboundUser.username,
        password: unboundUser.password,
      });
      assertStatus(s1Unbound, 200);
      assert.equal(s1Unbound.json.bound, false);

      assertProblem(
        await unboundClient.post('/api/v1/auth/login/two-factor/verify', { code: '123456', recovery: false }),
        [400, 403, 409],
        null,
        'T2-F3 unbound pending cannot call verify',
      );
      assertProblem(await unboundClient.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-F4: Invalid/replayed/used codes rejected on /login/two-factor/verify and hit 429 on 9th attempt', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f4') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      // First record a valid TOTP step
      const loginA = new HttpClient(baseUrl);
      await loginA.refreshCsrf();
      assertStatus(await loginA.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);
      const validStep = await bound.totp.nextCode();
      assertStatus(
        await loginA.post('/api/v1/auth/login/two-factor/verify', { code: validStep.code, recovery: false }),
        200,
      );

      // Start a new pending login and test replay, invalid, and 8-attempt lockout
      const loginB = new HttpClient(baseUrl);
      await loginB.refreshCsrf();
      assertStatus(await loginB.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);

      // Attempt 1: same-step TOTP replay
      assertProblem(
        await loginB.post('/api/v1/auth/login/two-factor/verify', { code: validStep.code, recovery: false }),
        [400, 401],
        null,
        'T2-F4 same-step replay rejected',
      );

      // Attempts 2..8: wrong codes
      for (let i = 2; i <= 8; i += 1) {
        assertProblem(
          await loginB.post('/api/v1/auth/login/two-factor/verify', {
            code: bound.totp.wrongCode(),
            recovery: false,
          }),
          [400, 401],
          null,
          `T2-F4 invalid verify #${i}`,
        );
      }

      // Attempt 9: rate limited even with valid TOTP
      const { code: freshCode } = await bound.totp.nextCode();
      const ninth = await loginB.post('/api/v1/auth/login/two-factor/verify', {
        code: freshCode,
        recovery: false,
      });
      assertProblem(ninth, 429, ['TWO_FACTOR_RATE_LIMITED', 'LOGIN_RATE_LIMITED'], 'T2-F4 9th verify 429');
      assertProblem(await loginB.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-F5: Verify fails closed after /login/two-factor/cancel on same session', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f5') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      assertStatus(
        await client.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        200,
      );
      assertStatus(await client.post('/api/v1/auth/login/two-factor/cancel', {}), 204);

      const { code } = await bound.totp.nextCode();
      const res = await client.post('/api/v1/auth/login/two-factor/verify', {
        code,
        recovery: false,
      });
      assertProblem(res, [400, 401, 403], null, 'T2-F5 verify after cancel rejected');
      assertProblem(await client.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-F6: Disabling user or resetting password mid-pending-2FA blocks /login/two-factor/verify', async () => {
    const userA = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f6_a') });
    const boundA = await enrollAndConfirm2fa(userA.client, userA.password);

    const userB = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f6_b') });
    const boundB = await enrollAndConfirm2fa(userB.client, userB.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      // Case 1: Disabled mid-pending-login
      const clientA = new HttpClient(baseUrl);
      await clientA.refreshCsrf();
      assertStatus(await clientA.post('/api/v1/auth/login', { username: userA.username, password: userA.password }), 200);
      assertStatus(await owner.client.patch(`/api/v1/users/${userA.id}/status`, {}), 200, 'T2-F6 disable userA');

      const verifyA = await clientA.post('/api/v1/auth/login/two-factor/verify', {
        code: (await boundA.totp.nextCode()).code,
        recovery: false,
      });
      assertProblem(verifyA, [401, 403, 409], null, 'T2-F6 disabled user blocked at step 2');

      // Case 2: Password changed via 2FA recovery mid-pending-login (passwordHashDigest mismatch)
      const clientB = new HttpClient(baseUrl);
      await clientB.refreshCsrf();
      assertStatus(await clientB.post('/api/v1/auth/login', { username: userB.username, password: userB.password }), 200);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: userB.username,
          code: (await boundB.totp.nextCode()).code,
          recovery: false,
          newPassword: 'ChangedMidFlight!2026',
        }),
        204,
        'T2-F6 reset userB password mid-pending-login',
      );

      const verifyB = await clientB.post('/api/v1/auth/login/two-factor/verify', {
        code: (await boundB.totp.nextCode()).code,
        recovery: false,
      });
      assertProblem(verifyB, [400, 401, 403, 409], null, 'T2-F6 stale passwordHashDigest blocked at step 2');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T2-F7: Wrong password at step 1 with Login 2FA ON returns 401 and hits 429 on 9th failure', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2f7') });
    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      for (let i = 0; i < 8; i += 1) {
        const res = await client.post('/api/v1/auth/login', {
          username: member.username,
          password: 'WrongPassword!123',
        });
        assertProblem(res, 401, 'BAD_CREDENTIALS', `T2-F7 step1 fail #${i + 1}`);
        assert.equal(res.json.requiresTwoFactor, undefined);
      }

      const ninth = await client.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertProblem(ninth, 429, 'LOGIN_RATE_LIMITED', 'T2-F7 9th attempt 429');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });
});
