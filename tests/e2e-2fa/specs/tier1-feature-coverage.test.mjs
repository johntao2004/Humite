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
  loginWith2fa,
  optionalSpaRouteSmoke,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  setVaultPermission,
  setVaultPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import {
  HttpClient,
  assertNoStore,
  assertProblem,
  assertStatus,
  assertUnverifiedExpiry,
  parseExpiryMs,
} from '../lib/http-client.mjs';
import { MockSmtpServer, extractRecoveryToken } from '../lib/mock-smtp.mjs';
import { TotpStepCursor, parseOtpAuthUri } from '../lib/totp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

describe('Tier 1 — Feature Coverage (Areas A–F, 34 cases)', () => {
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
  // Area A: Account 2FA Bind / Status / Rebind / Reset (F1, F6) — 6 Tests
  // =========================================================================

  test('T1-A1: MEMBER binds account 2FA when Vault policy is OFF', async () => {
    await optionalSpaRouteSmoke('/profile');
    await setVaultPolicy(owner.client, false);
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1a1') });

    const beforeRes = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(beforeRes, 200, 'T1-A1 initial status');
    assertNoStore(beforeRes, 'T1-A1 status');
    assert.equal(beforeRes.json.enabled, false);
    assert.equal(beforeRes.json.configured, true);
    assert.equal(beforeRes.json.bound, false);
    assert.equal(beforeRes.json.verified, false);
    assertUnverifiedExpiry(beforeRes.json, 'T1-A1 initial status');

    const bound = await enrollAndConfirm2fa(member.client, member.password);
    assert.equal(bound.recoveryCodes.length, 10);
    for (const code of bound.recoveryCodes) {
      assert.match(code, /^[0-9A-F]{8}-[0-9A-F]{8}-[0-9A-F]{8}-[0-9A-F]{8}$/);
    }

    const afterRes = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(afterRes, 200, 'T1-A1 after bind');
    assertNoStore(afterRes, 'T1-A1 after bind');
    assert.equal(afterRes.json.bound, true);
    assert.equal(afterRes.json.enabled, false);
    assert.equal(afterRes.json.configured, true);
    assert.equal(afterRes.json.verified, false);
  });

  test('T1-A2: ADMIN binds account 2FA when Vault policy is OFF and binding persists across fresh login', async () => {
    await setVaultPolicy(owner.client, false);
    const admin = await createActivatedUser(owner.client, { role: 'ADMIN', username: uniqueUsername('t1a2') });

    await enrollAndConfirm2fa(admin.client, admin.password);

    const fresh = new HttpClient(baseUrl);
    await fresh.refreshCsrf();
    const loginRes = await fresh.post('/api/v1/auth/login', {
      username: admin.username,
      password: admin.password,
    });
    assertStatus(loginRes, 200, 'T1-A2 re-login');

    const statusRes = await fresh.get('/api/v1/auth/two-factor/status');
    assertStatus(statusRes, 200, 'T1-A2 fresh status');
    assert.equal(statusRes.json.bound, true);
    assert.equal(statusRes.json.enabled, false);
    assert.equal(statusRes.json.verified, false);
  });

  test('T1-A3: OWNER binds account 2FA when Vault policy is OFF without Vault session grant', async () => {
    await setVaultPolicy(owner.client, false);
    const initial = await owner.client.get('/api/v1/auth/two-factor/status');
    assertStatus(initial, 200, 'T1-A3 owner status');

    if (initial.json.bound && owner.totp) {
      const { code } = await owner.totp.nextCode();
      const rst = await owner.client.post('/api/v1/auth/two-factor/reset', {
        password: owner.password,
        code,
        recovery: false,
      });
      assertStatus(rst, 204, 'T1-A3 cleanup prior owner bind');
    }

    const enrolled = await enrollAndConfirm2fa(owner.client, owner.password);
    owner.totp = enrolled.totp;
    owner.recoveryCodes = enrolled.recoveryCodes;

    try {
      const afterRes = await owner.client.get('/api/v1/auth/two-factor/status');
      assertStatus(afterRes, 200, 'T1-A3 after bind');
      assert.equal(afterRes.json.bound, true);
      assert.equal(afterRes.json.verified, false);
    } finally {
      const { code } = await owner.totp.nextCode();
      const rst = await owner.client.post('/api/v1/auth/two-factor/reset', {
        password: owner.password,
        code,
        recovery: false,
      });
      assertStatus(rst, 204, 'T1-A3 restore unbound owner');
      owner.totp = null;
      owner.recoveryCodes = [];
    }
  });

  test('T1-A4: MEMBER with vault.use revoked still binds account 2FA', async () => {
    await setVaultPolicy(owner.client, false);
    await setVaultPermission(owner.client, 'MEMBER', false);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1a4') });
      const enrolled = await enrollAndConfirm2fa(member.client, member.password);
      assert.equal(enrolled.recoveryCodes.length, 10);

      const statusRes = await member.client.get('/api/v1/auth/two-factor/status');
      assertStatus(statusRes, 200, 'T1-A4 status');
      assert.equal(statusRes.json.bound, true);
      assert.equal(statusRes.json.verified, false);
    } finally {
      await setVaultPermission(owner.client, 'MEMBER', true);
    }
  });

  test('T1-A5: Bound MEMBER resets and rebinds account 2FA invalidating old secret and recovery codes', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1a5') });
    const first = await enrollAndConfirm2fa(member.client, member.password);

    const { code: resetCode } = await first.totp.nextCode();
    const resetRes = await member.client.post('/api/v1/auth/two-factor/reset', {
      password: member.password,
      code: resetCode,
      recovery: false,
    });
    assertStatus(resetRes, 204, 'T1-A5 reset');

    const midStatus = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(midStatus, 200, 'T1-A5 mid status');
    assert.equal(midStatus.json.bound, false);

    const second = await enrollAndConfirm2fa(member.client, member.password);
    assert.notEqual(second.secret, first.secret);

    // Old recovery code must fail on email-less 2FA password reset
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const oldRecoveryAttempt = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: first.recoveryCodes[0],
      recovery: true,
      newPassword: 'NewPassword!2026',
    });
    assertProblem(oldRecoveryAttempt, [400, 401], null, 'T1-A5 old recovery code rejected');

    // Old TOTP secret must fail
    const oldTotp = await first.totp.nextCode();
    const oldTotpAttempt = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: oldTotp.code,
      recovery: false,
      newPassword: 'NewPassword!2026',
    });
    assertProblem(oldTotpAttempt, [400, 401], null, 'T1-A5 old totp rejected');

    // New TOTP secret must succeed
    const newTotp = await second.totp.nextCode();
    const newTotpAttempt = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: newTotp.code,
      recovery: false,
      newPassword: 'NewPassword!2026',
    });
    assertStatus(newTotpAttempt, 204, 'T1-A5 new totp reset');
  });

  test('T1-A6: Bound MEMBER resets account 2FA using normalized 32-hex recovery code', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1a6') });
    const first = await enrollAndConfirm2fa(member.client, member.password);

    // Lowercase, without hyphens
    const normalizedLower = first.recoveryCodes[0].replace(/-/g, '').toLowerCase();
    const reset1 = await member.client.post('/api/v1/auth/two-factor/reset', {
      password: member.password,
      code: normalizedLower,
      recovery: true,
    });
    assertStatus(reset1, 204, 'T1-A6 reset lowercase no-hyphen');

    const status1 = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(status1, 200);
    assert.equal(status1.json.bound, false);

    // Re-bind and reset with uppercase dashed code
    const second = await enrollAndConfirm2fa(member.client, member.password);
    const reset2 = await member.client.post('/api/v1/auth/two-factor/reset', {
      password: member.password,
      code: second.recoveryCodes[1],
      recovery: true,
    });
    assertStatus(reset2, 204, 'T1-A6 reset uppercase dashed');

    const status2 = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(status2, 200);
    assert.equal(status2.json.bound, false);
  });

  // =========================================================================
  // Area B: Vault 2FA Compatibility & Step-Up (R3, F1) — 5 Tests
  // =========================================================================

  test('T1-B1: OWNER enables Vault policy; bound MEMBER with vault.use unlocks Vault via TOTP', async () => {
    await optionalSpaRouteSmoke('/vault');
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1b1') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setVaultPolicy(owner.client, true);
    try {
      const preOpen = await member.client.post('/api/v1/vault/key/open', {});
      assertProblem(preOpen, 403, 'TWO_FACTOR_REQUIRED', 'T1-B1 vault blocked before verify');

      const { code } = await bound.totp.nextCode();
      const verifyRes = await member.client.post('/api/v1/auth/two-factor/verify', {
        code,
        recovery: false,
      });
      assertStatus(verifyRes, 200, 'T1-B1 vault verify');
      assertNoStore(verifyRes, 'T1-B1 vault verify');
      assert.equal(verifyRes.json.verified, true);
      assert.ok(parseExpiryMs(verifyRes.json.expiresAt) > Date.now());

      const openRes = await member.client.post('/api/v1/vault/key/open', {});
      assertStatus(openRes, 200, 'T1-B1 vault key open');
      assertNoStore(openRes, 'T1-B1 vault key open');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T1-B2: Unbound MEMBER with vault.use enrolls when Vault policy ON and performs Vault object ops', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1b2') });
      await enrollAndConfirm2fa(member.client, member.password);

      const statusRes = await member.client.get('/api/v1/auth/two-factor/status');
      assertStatus(statusRes, 200, 'T1-B2 status');
      assert.equal(statusRes.json.bound, true);
      assert.equal(statusRes.json.verified, true);

      const openRes = await member.client.post('/api/v1/vault/key/open', {});
      assertStatus(openRes, 200, 'T1-B2 open vault key');
      assertNoStore(openRes, 'T1-B2 open vault key');

      const objectId = crypto.randomUUID();
      const createRes = await member.client.post(`/api/v1/vault/objects/${objectId}`, {
        manifest: JSON.stringify({ name: 'test.txt', size: 32 }),
        state: JSON.stringify({ v: 1 }),
        chunkCount: 1,
      });
      assertStatus(createRes, 204, 'T1-B2 create vault object');

      const chunkBytes = crypto.randomBytes(32);
      const putChunk = await member.client.rawRequest('PUT', `/api/v1/vault/objects/${objectId}/chunks/0`, {
        headers: { 'Content-Type': 'application/octet-stream' },
        rawBody: chunkBytes,
      });
      assertStatus(putChunk, 204, 'T1-B2 upload chunk');

      const listRes = await member.client.get('/api/v1/vault/objects');
      assertStatus(listRes, 200, 'T1-B2 list objects');
      assertNoStore(listRes, 'T1-B2 list objects');
      assert.ok(listRes.json.some((item) => item.id === objectId));

      const delRes = await member.client.delete(`/api/v1/vault/objects/${objectId}`);
      assertStatus(delRes, 204, 'T1-B2 delete object');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T1-B3: Vault-authorized user verifies Vault using single-use 32-hex recovery code', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1b3') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setVaultPolicy(owner.client, true);
    try {
      const recoveryCode = bound.recoveryCodes[0];
      const verifyRes = await member.client.post('/api/v1/auth/two-factor/verify', {
        code: recoveryCode,
        recovery: true,
      });
      assertStatus(verifyRes, 200, 'T1-B3 verify with recovery code');
      assert.equal(verifyRes.json.verified, true);

      // Lock and try reusing same recovery code
      assertStatus(await member.client.post('/api/v1/auth/two-factor/lock', {}), 204, 'T1-B3 lock');
      const replayRes = await member.client.post('/api/v1/auth/two-factor/verify', {
        code: recoveryCode,
        recovery: true,
      });
      assertProblem(replayRes, 400, 'TWO_FACTOR_INVALID', 'T1-B3 recovery code single-use');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T1-B4: Lock Vault revokes Vault step-up grant while preserving normal login session', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1b4') });
      await enrollAndConfirm2fa(member.client, member.password);

      const lockRes = await member.client.post('/api/v1/auth/two-factor/lock', {});
      assertStatus(lockRes, 204, 'T1-B4 lock');

      const sessionRes = await member.client.get('/api/v1/auth/session');
      assertStatus(sessionRes, 200, 'T1-B4 session remains active');
      assert.equal(sessionRes.json.username, member.username);

      const openRes = await member.client.post('/api/v1/vault/key/open', {});
      assertProblem(openRes, 403, 'TWO_FACTOR_REQUIRED', 'T1-B4 vault requires re-verification');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T1-B5: Renew extends active Vault step-up grant expiry with Cache-Control: no-store', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1b5') });
      await enrollAndConfirm2fa(member.client, member.password);

      const s1 = await member.client.get('/api/v1/auth/two-factor/status');
      assertStatus(s1, 200);
      const exp1 = parseExpiryMs(s1.json.expiresAt);
      assert.ok(exp1 > Date.now());

      await new Promise((r) => setTimeout(r, 1100));
      const renewRes = await member.client.post('/api/v1/auth/two-factor/renew', {});
      assertStatus(renewRes, 200, 'T1-B5 renew');
      assertNoStore(renewRes, 'T1-B5 renew');
      assert.equal(renewRes.json.verified, true);
      const exp2 = parseExpiryMs(renewRes.json.expiresAt);
      assert.ok(exp2 > exp1, `Expected renewed expiry ${exp2} > ${exp1}`);
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  // =========================================================================
  // Area C: Email-less 2FA Password Reset (R1, F2, F7) — 6 Tests
  // =========================================================================

  test('T1-C1: Mail disabled + bound MEMBER resets password via TOTP; old fails and new succeeds', async () => {
    await optionalSpaRouteSmoke('/forgot-password');
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1c1') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const optsRes = await anon.get('/api/v1/auth/recovery/options');
    assertStatus(optsRes, 200, 'T1-C1 recovery options');
    assert.equal(optsRes.json.mailEnabled, false);
    assert.equal(optsRes.json.twoFactorConfigured, true);

    const newPassword = 'HumiteReset!2026';
    const { code } = await bound.totp.nextCode();
    const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code,
      recovery: false,
      newPassword,
    });
    assertStatus(resetRes, 204, 'T1-C1 2FA password reset');

    const oldLogin = new HttpClient(baseUrl);
    await oldLogin.refreshCsrf();
    assertProblem(
      await oldLogin.post('/api/v1/auth/login', { username: member.username, password: member.password }),
      401,
      'BAD_CREDENTIALS',
      'T1-C1 old password rejected',
    );

    const newLogin = new HttpClient(baseUrl);
    await newLogin.refreshCsrf();
    const okLogin = await newLogin.post('/api/v1/auth/login', { username: member.username, password: newPassword });
    assertStatus(okLogin, 200, 'T1-C1 new password login');
    assert.equal(okLogin.json.username, member.username);
  });

  test('T1-C2: Mail disabled + bound MEMBER resets password via single-use 32-hex recovery code', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1c2') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const recoveryCode = bound.recoveryCodes[2];
    const newPassword = 'HumiteRecReset!2026';
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: recoveryCode,
      recovery: true,
      newPassword,
    });
    assertStatus(resetRes, 204, 'T1-C2 reset via recovery code');

    // Login with new password succeeds
    const loginClient = new HttpClient(baseUrl);
    await loginClient.refreshCsrf();
    assertStatus(
      await loginClient.post('/api/v1/auth/login', { username: member.username, password: newPassword }),
      200,
      'T1-C2 login new password',
    );

    // Same recovery code is consumed
    const reuseRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: recoveryCode,
      recovery: true,
      newPassword: 'AnotherPassword!2026',
    });
    assertProblem(reuseRes, [400, 401], null, 'T1-C2 consumed recovery code rejected');
  });

  test('T1-C3: Mail enabled + bound MEMBER with NO recovery email resets password via 2FA', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1c3') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const opts = await anon.get('/api/v1/auth/recovery/options');
      assertStatus(opts, 200);
      assert.equal(opts.json.mailEnabled, true);

      const newPassword = 'NoEmailReset!2026';
      const { code } = await bound.totp.nextCode();
      const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code,
        recovery: false,
        newPassword,
      });
      assertStatus(resetRes, 204, 'T1-C3 mail enabled + no bound email allows 2FA reset');

      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(
        await login.post('/api/v1/auth/login', { username: member.username, password: newPassword }),
        200,
        'T1-C3 login with new password',
      );
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T1-C4: Mail disabled + bound OWNER and ADMIN each reset password via 2FA', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const admin = await createActivatedUser(owner.client, { role: 'ADMIN', username: uniqueUsername('t1c4_adm') });
    const adminBound = await enrollAndConfirm2fa(admin.client, admin.password);

    const ownerBound = await enrollAndConfirm2fa(owner.client, owner.password);
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    const adminNewPass = 'AdminReset!2026';
    const adminCode = (await adminBound.totp.nextCode()).code;
    assertStatus(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: admin.username,
        code: adminCode,
        recovery: false,
        newPassword: adminNewPass,
      }),
      204,
      'T1-C4 admin 2FA reset',
    );

    const ownerNewPass = 'OwnerTempReset!2026';
    const ownerCode = (await ownerBound.totp.nextCode()).code;
    try {
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: owner.username,
          code: ownerCode,
          recovery: false,
          newPassword: ownerNewPass,
        }),
        204,
        'T1-C4 owner 2FA reset',
      );

      // Re-login owner with new password, restore original owner password and unbind owner 2FA
      const ownerReauth = new HttpClient(baseUrl);
      await ownerReauth.refreshCsrf();
      assertStatus(
        await ownerReauth.post('/api/v1/auth/login', { username: owner.username, password: ownerNewPass }),
        200,
        'T1-C4 owner login with reset password',
      );
      assertStatus(
        await ownerReauth.put('/api/v1/auth/password', {
          currentPassword: ownerNewPass,
          newPassword: owner.password,
        }),
        200,
        'T1-C4 restore owner password',
      );
      const cleanCode = (await ownerBound.totp.nextCode()).code;
      assertStatus(
        await ownerReauth.post('/api/v1/auth/two-factor/reset', {
          password: owner.password,
          code: cleanCode,
          recovery: false,
        }),
        204,
        'T1-C4 cleanup owner 2FA',
      );
      owner.client = ownerReauth;
    } catch (err) {
      owner = await ensureOwnerSession(baseUrl, target);
      throw err;
    }
  });

  test('T1-C5: Case-insensitive username accepted by POST /api/v1/auth/recovery/two-factor/reset', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1c5case') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const mixedCaseUsername = member.username
      .split('')
      .map((ch, idx) => (idx % 2 === 0 ? ch.toUpperCase() : ch))
      .join('');
    const newPassword = 'CaseReset!2026';
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    const { code } = await bound.totp.nextCode();

    const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: mixedCaseUsername,
      code,
      recovery: false,
      newPassword,
    });
    assertStatus(resetRes, 204, 'T1-C5 mixed-case username 2FA reset');

    const login = new HttpClient(baseUrl);
    await login.refreshCsrf();
    assertStatus(
      await login.post('/api/v1/auth/login', { username: member.username, password: newPassword }),
      200,
      'T1-C5 login with new password',
    );
  });

  test('T1-C6: Recovery-only bound user lacking vault.use resets password via 2FA', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    await setVaultPermission(owner.client, 'MEMBER', false);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1c6') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const newPassword = 'NoVaultReset!2026';
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const { code } = await bound.totp.nextCode();

      const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code,
        recovery: false,
        newPassword,
      });
      assertStatus(resetRes, 204, 'T1-C6 non-vault user 2FA password reset');

      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(
        await login.post('/api/v1/auth/login', { username: member.username, password: newPassword }),
        200,
        'T1-C6 login after reset',
      );
    } finally {
      await setVaultPermission(owner.client, 'MEMBER', true);
    }
  });

  // =========================================================================
  // Area D: Email Binding & Email Password Reset Compatibility (R3) — 5 Tests
  // =========================================================================

  test('T1-D1: OWNER configures LOCAL SMTP and sends test mail received by MockSmtpServer', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const recipient = 't1d1-probe@humite.local';
      const res = await owner.client.post('/api/v1/mail/test', { email: recipient });
      assertStatus(res, 200, 'T1-D1 mail/test');
      const msg = await smtp.waitForMessage((m) => m.rcptTo.includes(recipient));
      assert.ok(msg.text.length > 0, 'Expected non-empty test email body');
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T1-D2: User binds and verifies recovery email via /recover#bind=<token>', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1d2') });
      const email = `${member.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(member.client, smtp, email, member.password);
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T1-D3: Email-bound user resets password via /recover#reset=<token> and revokes active sessions', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1d3') });
      const email = `${member.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(member.client, smtp, email, member.password);

      const countBefore = smtp.messages.length;
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const reqRes = await anon.post('/api/v1/auth/recovery/request', { email });
      assertStatus(reqRes, 200, 'T1-D3 recovery/request');

      const msg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore &&
          m.rcptTo.includes(email.toLowerCase()) &&
          Boolean(extractRecoveryToken(m, 'reset')),
      );
      const token = extractRecoveryToken(msg, 'reset');
      assert.ok(token, 'Expected /recover#reset=<token>');

      const newPassword = 'EmailReset!2026';
      const resetRes = await anon.post('/api/v1/auth/recovery/reset', { token, password: newPassword });
      assertStatus(resetRes, 200, 'T1-D3 recovery/reset');

      // Existing session must be revoked
      const oldSessRes = await member.client.get('/api/v1/auth/session');
      assertProblem(oldSessRes, 401, 'AUTH_REQUIRED', 'T1-D3 existing session revoked');

      // New password logs in
      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(
        await login.post('/api/v1/auth/login', { username: member.username, password: newPassword }),
        200,
        'T1-D3 login new password',
      );
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T1-D4: GET /api/v1/auth/recovery/options reflects live mailEnabled toggling', async () => {
    const anon = new HttpClient(baseUrl);
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const offRes = await anon.get('/api/v1/auth/recovery/options');
    assertStatus(offRes, 200);
    assert.equal(offRes.json.mailEnabled, false);
    assert.equal(offRes.json.twoFactorConfigured, true);

    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const onRes = await anon.get('/api/v1/auth/recovery/options');
      assertStatus(onRes, 200);
      assert.equal(onRes.json.mailEnabled, true);
      assert.equal(onRes.json.twoFactorConfigured, true);
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T1-D5: Unknown email to POST /api/v1/auth/recovery/request returns generic 200 without sending email', async () => {
    smtp.clear();
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const countBefore = smtp.messages.length;
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const res = await anon.post('/api/v1/auth/recovery/request', {
        email: `nonexistent_${Date.now()}@humite.local`,
      });
      assertStatus(res, 200, 'T1-D5 generic 200 for unknown email');
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(smtp.messages.length, countBefore, 'Must not send email for unknown address');
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  // =========================================================================
  // Area E: Admin Login-2FA Policy Toggle & Persistence (R2, F3, F8) — 5 Tests
  // =========================================================================

  test('T1-E1: OWNER reads initial login-two-factor-policy (enabled=false, configured=true)', async () => {
    await optionalSpaRouteSmoke('/settings');
    const res = await owner.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(res, 200, 'T1-E1 get policy');
    assert.equal(res.json.enabled, false);
    assert.equal(res.json.configured, true);
    assert.equal(typeof res.json.revision, 'number');
  });

  test('T1-E2: OWNER enables login-two-factor-policy and state persists across fresh session', async () => {
    const before = await owner.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(before, 200);
    const putRes = await owner.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: true,
      revision: before.json.revision,
    });
    assertStatus(putRes, 200, 'T1-E2 enable policy');
    try {
      assert.equal(putRes.json.enabled, true);
      assert.equal(putRes.json.configured, true);
      assert.equal(putRes.json.revision, before.json.revision + 1);

      // Verify persistence via fresh login
      const freshOwner = new HttpClient(baseUrl);
      await freshOwner.refreshCsrf();
      const step1 = await freshOwner.post('/api/v1/auth/login', {
        username: owner.username,
        password: owner.password,
      });
      assertStatus(step1, 200, 'T1-E2 login reflects enabled policy');
      assert.equal(step1.json.requiresTwoFactor, true);
      await freshOwner.post('/api/v1/auth/login/two-factor/cancel', {});
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-E3: OWNER disables login-two-factor-policy with optimistic revision', async () => {
    const onPolicy = await setLogin2faPolicy(owner.client, true);
    assert.equal(onPolicy.enabled, true);

    const putOff = await owner.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: false,
      revision: onPolicy.revision,
    });
    assertStatus(putOff, 200, 'T1-E3 disable policy');
    assert.equal(putOff.json.enabled, false);
    assert.equal(putOff.json.revision, onPolicy.revision + 1);

    const verify = await owner.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(verify, 200);
    assert.equal(verify.json.enabled, false);
  });

  test('T1-E4: ADMIN can view GET /api/v1/users/login-two-factor-policy (200)', async () => {
    const admin = await createActivatedUser(owner.client, { role: 'ADMIN', username: uniqueUsername('t1e4') });
    const res = await admin.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(res, 200, 'T1-E4 admin view policy');
    assert.equal(typeof res.json.enabled, 'boolean');
    assert.equal(res.json.configured, true);
    assert.equal(typeof res.json.revision, 'number');
  });

  test('T1-E5: GET /api/v1/auth/two-factor/status reflects loginTwoFactorEnabled ON and OFF', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1e5') });

    await setLogin2faPolicy(owner.client, false);
    const offStatus = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(offStatus, 200);
    assert.equal(offStatus.json.loginTwoFactorEnabled, false);

    await setLogin2faPolicy(owner.client, true);
    try {
      const onStatus = await member.client.get('/api/v1/auth/two-factor/status');
      assertStatus(onStatus, 200);
      assert.equal(onStatus.json.loginTwoFactorEnabled, true);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  // =========================================================================
  // Area F: Login 2FA Challenge / Verify / Enroll / Cancel & Direct Login (7)
  // =========================================================================

  test('T1-F1: Login 2FA OFF logs bound user in directly with SessionUser', async () => {
    await optionalSpaRouteSmoke('/login');
    await setLogin2faPolicy(owner.client, false);
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f1') });
    await enrollAndConfirm2fa(member.client, member.password);

    const client = new HttpClient(baseUrl);
    await client.refreshCsrf();
    const loginRes = await client.post('/api/v1/auth/login', {
      username: member.username,
      password: member.password,
    });
    assertStatus(loginRes, 200, 'T1-F1 direct login');
    assert.equal(loginRes.json.username, member.username);
    assert.equal(loginRes.json.requiresTwoFactor, undefined);

    const sessRes = await client.get('/api/v1/auth/session');
    assertStatus(sessRes, 200, 'T1-F1 authenticated session');
    assert.equal(sessRes.json.username, member.username);
  });

  test('T1-F2: Login 2FA ON + bound user returns requiresTwoFactor challenge while session stays 401', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f2') });
    await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const loginRes = await client.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(loginRes, 200, 'T1-F2 challenge');
      assert.equal(loginRes.json.requiresTwoFactor, true);
      assert.equal(loginRes.json.bound, true);
      assert.equal(loginRes.json.enrollmentRequired, false);

      assertProblem(await client.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED', 'T1-F2 session still 401');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-F3: Pending-2FA bound user verifies with TOTP and establishes authenticated session with no-store', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f3') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const { client, user, step2 } = await loginWith2fa(baseUrl, member.username, member.password, bound.totp);
      assertNoStore(step2, 'T1-F3 verify no-store');
      assert.equal(user.username, member.username);

      const sess = await client.get('/api/v1/auth/session');
      assertStatus(sess, 200, 'T1-F3 session established');
      assert.equal(sess.json.username, member.username);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-F4: Pending-2FA bound user verifies with single-use 32-hex recovery code', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f4') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const code = bound.recoveryCodes[0];
      const { client, user } = await loginWith2fa(baseUrl, member.username, member.password, code, {
        recovery: true,
      });
      assert.equal(user.username, member.username);
      assertStatus(await client.get('/api/v1/auth/session'), 200, 'T1-F4 authenticated');

      // Reusing same recovery code on next login must fail
      const retry = new HttpClient(baseUrl);
      await retry.refreshCsrf();
      assertStatus(
        await retry.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        200,
      );
      const badVerify = await retry.post('/api/v1/auth/login/two-factor/verify', {
        code,
        recovery: true,
      });
      assertProblem(badVerify, [400, 401], null, 'T1-F4 consumed recovery code rejected');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-F5: Login 2FA ON + unbound user starts inline enrollment without re-entering password', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f5') });
    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const step1 = await client.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(step1, 200, 'T1-F5 step1');
      assert.equal(step1.json.requiresTwoFactor, true);
      assert.equal(step1.json.bound, false);
      assert.equal(step1.json.enrollmentRequired, true);

      const enrollRes = await client.post('/api/v1/auth/login/two-factor/enrollment', {});
      assertStatus(enrollRes, 200, 'T1-F5 inline enrollment');
      assertNoStore(enrollRes, 'T1-F5 inline enrollment no-store');
      assert.ok(enrollRes.json.id);
      assert.ok(enrollRes.json.secret);
      assert.equal(parseOtpAuthUri(enrollRes.json.uri).secret, enrollRes.json.secret);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-F6: Unbound pending-2FA user confirms inline enrollment, receives 10 codes, and authenticates', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f6') });
    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const step1 = await client.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(step1, 200);
      assert.equal(step1.json.enrollmentRequired, true);

      const enrollRes = await client.post('/api/v1/auth/login/two-factor/enrollment', {});
      assertStatus(enrollRes, 200);
      const totp = new TotpStepCursor(enrollRes.json.secret);
      const { code } = await totp.nextCode();

      const confirmRes = await client.post('/api/v1/auth/login/two-factor/confirm', {
        id: enrollRes.json.id,
        code,
      });
      assertStatus(confirmRes, 200, 'T1-F6 inline confirm');
      assertNoStore(confirmRes, 'T1-F6 inline confirm no-store');
      assert.equal(confirmRes.json.recoveryCodes?.length, 10);
      assert.equal(confirmRes.json.user?.username, member.username);

      const sess = await client.get('/api/v1/auth/session');
      assertStatus(sess, 200, 'T1-F6 authenticated session');
      const status = await client.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T1-F7: Pending-2FA user cancels challenge and clears pending state', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t1f7') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const client = new HttpClient(baseUrl);
      await client.refreshCsrf();
      const step1 = await client.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(step1, 200);
      assert.equal(step1.json.requiresTwoFactor, true);

      const cancelRes = await client.post('/api/v1/auth/login/two-factor/cancel', {});
      assertStatus(cancelRes, 204, 'T1-F7 cancel');
      assertNoStore(cancelRes, 'T1-F7 cancel no-store');

      assertProblem(await client.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED', 'T1-F7 session stays 401');

      const { code } = await bound.totp.nextCode();
      const afterCancelVerify = await client.post('/api/v1/auth/login/two-factor/verify', {
        code,
        recovery: false,
      });
      assertProblem(afterCancelVerify, [400, 401, 403], null, 'T1-F7 verify after cancel rejected');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });
});
