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
  setVaultPermission,
  setVaultPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer } from '../lib/mock-smtp.mjs';
import { TotpStepCursor } from '../lib/totp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

// Isolated JVM boot group: max 6 failed 2fa-reset-ip attempts (T2-C1:1 + T2-C2:3 + T2-C3:2 = 6 < 8).
describe('Tier 2 Part 1 — Account 2FA, Vault 2FA & Recovery Boundaries (14 cases)', () => {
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
  // Area A Boundaries (Account 2FA) — 6 Tests
  // =========================================================================

  test('T2-A1: POST /api/v1/auth/two-factor/enrollment with wrong password returns 400 PASSWORD_INVALID', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a1') });
    const res = await member.client.post('/api/v1/auth/two-factor/enrollment', {
      password: 'WrongPassword!999',
    });
    assertProblem(res, 400, 'PASSWORD_INVALID', 'T2-A1 wrong password enrollment');

    const status = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(status, 200);
    assert.equal(status.json.bound, false);
  });

  test('T2-A2: POST /api/v1/auth/two-factor/confirm with wrong TOTP or malformed code returns 400', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a2') });
    const enroll = await member.client.post('/api/v1/auth/two-factor/enrollment', { password: member.password });
    assertStatus(enroll, 200);

    const cursor = new TotpStepCursor(enroll.json.secret);
    const badDigits = await member.client.post('/api/v1/auth/two-factor/confirm', {
      id: enroll.json.id,
      code: '12345',
    });
    assertProblem(badDigits, 400, 'VALIDATION_FAILED', 'T2-A2 malformed 5-digit code');

    const wrongOtp = await member.client.post('/api/v1/auth/two-factor/confirm', {
      id: enroll.json.id,
      code: cursor.wrongCode(),
    });
    assertProblem(wrongOtp, 400, 'TWO_FACTOR_INVALID', 'T2-A2 wrong 6-digit code');

    const status = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(status, 200);
    assert.equal(status.json.bound, false);
  });

  test('T2-A3: Confirm with mismatched enrollment UUID returns 409; re-enroll when bound returns 409 TWO_FACTOR_ALREADY_BOUND', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a3') });
    const enroll = await member.client.post('/api/v1/auth/two-factor/enrollment', { password: member.password });
    assertStatus(enroll, 200);

    const cursor = new TotpStepCursor(enroll.json.secret);
    const wrongId = crypto.randomUUID();
    const { code } = await cursor.nextCode();
    const mismatchRes = await member.client.post('/api/v1/auth/two-factor/confirm', {
      id: wrongId,
      code,
    });
    assertProblem(mismatchRes, 409, 'TWO_FACTOR_ENROLLMENT_EXPIRED', 'T2-A3 mismatched enrollment id');

    // Complete real enrollment
    const { code: realCode } = await cursor.nextCode();
    assertStatus(
      await member.client.post('/api/v1/auth/two-factor/confirm', { id: enroll.json.id, code: realCode }),
      200,
      'T2-A3 confirm real enrollment',
    );

    // Attempting enrollment again when already bound -> 409 TWO_FACTOR_ALREADY_BOUND
    const reEnroll = await member.client.post('/api/v1/auth/two-factor/enrollment', {
      password: member.password,
    });
    assertProblem(reEnroll, 409, 'TWO_FACTOR_ALREADY_BOUND', 'T2-A3 already bound');
  });

  test('T2-A4: TOTP same-step replay rejected on second verification/reset', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a4') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      // Next valid step used for Vault verify
      const stepCode = await bound.totp.nextCode();
      const firstVerify = await member.client.post('/api/v1/auth/two-factor/verify', {
        code: stepCode.code,
        recovery: false,
      });
      assertStatus(firstVerify, 200, 'T2-A4 first verify');

      // Replay the exact same step code on account 2FA reset (or verify)
      const replayReset = await member.client.post('/api/v1/auth/two-factor/reset', {
        password: member.password,
        code: stepCode.code,
        recovery: false,
      });
      assertProblem(replayReset, 400, 'TWO_FACTOR_INVALID', 'T2-A4 same-step replay rejected');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T2-A5: Malformed or already-consumed recovery code rejected with 400 TWO_FACTOR_INVALID', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a5') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const badFormat = await member.client.post('/api/v1/auth/two-factor/verify', {
        code: 'NOT-HEX-CODE',
        recovery: true,
      });
      assertProblem(badFormat, 400, 'TWO_FACTOR_INVALID', 'T2-A5 malformed recovery code');

      const oneCode = bound.recoveryCodes[0];
      assertStatus(
        await member.client.post('/api/v1/auth/two-factor/verify', { code: oneCode, recovery: true }),
        200,
        'T2-A5 consume recovery code once',
      );

      // Reusing same code in /two-factor/reset must fail
      const reuse = await member.client.post('/api/v1/auth/two-factor/reset', {
        password: member.password,
        code: oneCode,
        recovery: true,
      });
      assertProblem(reuse, 400, 'TWO_FACTOR_INVALID', 'T2-A5 consumed recovery code rejected');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T2-A6: 8 failed account 2FA attempts within 5 min -> 9th returns 429 TWO_FACTOR_RATE_LIMITED', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2a6') });
    for (let i = 0; i < 8; i += 1) {
      const failRes = await member.client.post('/api/v1/auth/two-factor/enrollment', {
        password: 'WrongPassword!123',
      });
      assertProblem(failRes, 400, 'PASSWORD_INVALID', `T2-A6 failure #${i + 1}`);
    }

    const ninth = await member.client.post('/api/v1/auth/two-factor/enrollment', {
      password: member.password,
    });
    assertProblem(ninth, 429, 'TWO_FACTOR_RATE_LIMITED', 'T2-A6 9th attempt rate limited');
  });

  // =========================================================================
  // Area B Boundaries (Vault 2FA) — 5 Tests
  // =========================================================================

  test('T2-B1: MEMBER without vault.use receives 403 PERMISSION_DENIED on /vault/objects and /two-factor/verify', async () => {
    await setVaultPolicy(owner.client, true);
    await setVaultPermission(owner.client, 'MEMBER', false);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2b1') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);

      const objectsRes = await member.client.get('/api/v1/vault/objects');
      assertProblem(objectsRes, 403, 'PERMISSION_DENIED', 'T2-B1 /vault/objects denied');

      const { code } = await bound.totp.nextCode();
      const verifyRes = await member.client.post('/api/v1/auth/two-factor/verify', {
        code,
        recovery: false,
      });
      assertProblem(verifyRes, 403, 'PERMISSION_DENIED', 'T2-B1 /two-factor/verify denied');
    } finally {
      await setVaultPermission(owner.client, 'MEMBER', true);
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T2-B2: Vault policy disabled returns 403 VAULT_DISABLED on /vault/key/open and /two-factor/verify', async () => {
    await setVaultPolicy(owner.client, false);
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2b2') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const openRes = await member.client.post('/api/v1/vault/key/open', {});
    assertProblem(openRes, 403, 'VAULT_DISABLED', 'T2-B2 /vault/key/open when disabled');

    const { code } = await bound.totp.nextCode();
    const verifyRes = await member.client.post('/api/v1/auth/two-factor/verify', {
      code,
      recovery: false,
    });
    assertProblem(verifyRes, 403, 'VAULT_DISABLED', 'T2-B2 /two-factor/verify when disabled');
  });

  test('T2-B3: Unverified or locked Vault session returns 403 TWO_FACTOR_REQUIRED on /vault/config and /two-factor/renew', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2b3') });
      await enrollAndConfirm2fa(member.client, member.password);

      // Lock immediately so grant is absent
      assertStatus(await member.client.post('/api/v1/auth/two-factor/lock', {}), 204);

      assertProblem(
        await member.client.get('/api/v1/vault/config'),
        403,
        'TWO_FACTOR_REQUIRED',
        'T2-B3 /vault/config after lock',
      );
      assertProblem(
        await member.client.post('/api/v1/auth/two-factor/renew', {}),
        403,
        'TWO_FACTOR_REQUIRED',
        'T2-B3 /two-factor/renew cannot resurrect locked grant',
      );
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T2-B4: Toggling Vault policy OFF->ON invalidates prior Vault step-up grant', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2b4') });
      await enrollAndConfirm2fa(member.client, member.password);

      assertStatus(await member.client.get('/api/v1/vault/config'), 200, 'T2-B4 initial vault access');

      await setVaultPolicy(owner.client, false);
      await setVaultPolicy(owner.client, true);

      const afterToggle = await member.client.get('/api/v1/vault/config');
      assertProblem(afterToggle, 403, 'TWO_FACTOR_REQUIRED', 'T2-B4 grant invalidated by policy revision change');
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T2-B5: Resetting/rebinding 2FA invalidates prior Vault step-up grant immediately', async () => {
    await setVaultPolicy(owner.client, true);
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2b5') });
      const first = await enrollAndConfirm2fa(member.client, member.password);
      assertStatus(await member.client.get('/api/v1/vault/config'), 200, 'T2-B5 verified before reset');

      const { code } = await first.totp.nextCode();
      assertStatus(
        await member.client.post('/api/v1/auth/two-factor/reset', {
          password: member.password,
          code,
          recovery: false,
        }),
        204,
        'T2-B5 reset 2FA',
      );

      assertProblem(
        await member.client.get('/api/v1/vault/config'),
        403,
        ['TWO_FACTOR_REQUIRED', 'TWO_FACTOR_SETUP_REQUIRED'],
        'T2-B5 vault blocked immediately after 2FA reset',
      );
    } finally {
      await setVaultPolicy(owner.client, false);
    }
  });

  // =========================================================================
  // Area C Boundaries Part 1 (C1..C3 = 6 total 2fa-reset-ip failures) — 3 Tests
  // =========================================================================

  test('T2-C1: Mail enabled AND recovery email bound -> 2FA password reset rejected and password unchanged', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c1') });
      const bound = await enrollAndConfirm2fa(member.client, member.password);
      await bindRecoveryEmailViaSmtp(member.client, smtp, `${member.username}@humite.local`, member.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const { code } = await bound.totp.nextCode();
      const resetRes = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code,
        recovery: false,
        newPassword: 'ShouldNotWork!2026',
      });
      assertProblem(resetRes, [400, 401, 403], null, 'T2-C1 2FA reset blocked when mail+email present');

      // Original password still works
      const login = new HttpClient(baseUrl);
      await login.refreshCsrf();
      assertStatus(
        await login.post('/api/v1/auth/login', { username: member.username, password: member.password }),
        200,
        'T2-C1 original password intact',
      );
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T2-C2: Invalid, expired, or same-step replayed TOTP rejected on /auth/recovery/two-factor/reset', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c2') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    // 1. Invalid code
    assertProblem(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: bound.totp.wrongCode(),
        recovery: false,
        newPassword: 'ChangedPass!2026',
      }),
      [400, 401],
      null,
      'T2-C2 invalid code',
    );

    // 2. Expired code (-10 steps = 5 minutes old)
    assertProblem(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: bound.totp.expiredCode(-10).code,
        recovery: false,
        newPassword: 'ChangedPass!2026',
      }),
      [400, 401],
      null,
      'T2-C2 expired code',
    );

    // 3. Same-step replay (first valid reset consumes step, second with exact same code must fail)
    const step = await bound.totp.nextCode();
    const pass1 = 'FirstValidReset!2026';
    assertStatus(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: step.code,
        recovery: false,
        newPassword: pass1,
      }),
      204,
      'T2-C2 initial valid reset',
    );

    const replay = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: step.code,
      recovery: false,
      newPassword: 'SecondReplayReset!2026',
    });
    assertProblem(replay, [400, 401], null, 'T2-C2 same-step replay rejected');

    // Password remains pass1
    const login = new HttpClient(baseUrl);
    await login.refreshCsrf();
    assertStatus(
      await login.post('/api/v1/auth/login', { username: member.username, password: pass1 }),
      200,
      'T2-C2 password remains pass1',
    );
  });

  test('T2-C3: Consumed or malformed recovery code rejected on /auth/recovery/two-factor/reset', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c3') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    assertProblem(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: 'INVALID-HEX-CODE',
        recovery: true,
        newPassword: 'ChangedPass!2026',
      }),
      [400, 401],
      null,
      'T2-C3 malformed recovery code',
    );

    // Consume code #0 via valid reset, then replay it
    const usedCode = bound.recoveryCodes[0];
    const pass1 = 'ConsumedFirst!2026';
    assertStatus(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: usedCode,
        recovery: true,
        newPassword: pass1,
      }),
      204,
      'T2-C3 first use of recovery code',
    );

    const reuse = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code: usedCode,
      recovery: true,
      newPassword: 'ConsumedSecond!2026',
    });
    assertProblem(reuse, [400, 401], null, 'T2-C3 consumed recovery code rejected');
  });
});
