import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  optionalSpaRouteSmoke,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  setRegistrationEnabled,
  setVaultPermission,
  setVaultPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertNoStore, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer, extractRecoveryToken } from '../lib/mock-smtp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

describe('Tier 4 — Real-World Multi-Actor End-to-End Scenarios (5 scenarios; T4-05 isolated)', () => {
  before(async () => {
    baseUrl = target.baseUrl;
    assert.ok(baseUrl, 'HUMITE_E2E_BASE_URL must be set (or run via tests/e2e-2fa/run.mjs)');
    smtp = new MockSmtpServer();
    await smtp.start('127.0.0.1', 0);
  });

  after(async () => {
    if (owner?.client && smtp?.port) {
      await resetGlobalPoliciesToBaseline(owner.client, smtp.port).catch(() => {});
    }
    if (smtp) {
      await smtp.stop();
    }
  });

  test('T4-01: Cold-start onboarding, self-registration, profile 2FA bind (Vault OFF), and email-less 2FA recovery', async () => {
    await optionalSpaRouteSmoke('/setup');
    await optionalSpaRouteSmoke('/register');
    await optionalSpaRouteSmoke('/profile');
    await optionalSpaRouteSmoke('/forgot-password');
    await optionalSpaRouteSmoke('/recover');

    const probe = new HttpClient(baseUrl);
    const setupStatus = await probe.get('/api/v1/auth/setup-status');
    assertStatus(setupStatus, 200, 'T4-01 setup-status');

    if (!setupStatus.json.initialized) {
      // Verify uninitialized server gates API calls with 503 SETUP_REQUIRED
      assertProblem(await probe.get('/api/v1/books'), 503, 'SETUP_REQUIRED', 'T4-01 pre-setup gate');
    } else {
      await probe.refreshCsrf();
      assertProblem(
        await probe.post('/api/v1/auth/setup', {
          username: 'duplicate_owner',
          displayName: 'Duplicate',
          password: 'HumiteOwner!2026',
        }),
        409,
        'ALREADY_INITIALIZED',
        'T4-01 already initialized guard',
      );
    }

    owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);

    // Owner enables public self-registration
    await setRegistrationEnabled(owner.client, true);
    try {
      const regUsername = uniqueUsername('t4_01_reg');
      const regPassword = 'SelfRegPass!2026';
      const regClient = new HttpClient(baseUrl);
      await regClient.refreshCsrf();
      const regRes = await regClient.post('/api/v1/auth/register', {
        username: regUsername,
        displayName: 'Self Registered Member',
        password: regPassword,
      });
      assertStatus(regRes, 200, 'T4-01 self-register');
      assert.equal(regRes.json.registered, true);

      // Member signs in
      assertStatus(
        await regClient.post('/api/v1/auth/login', { username: regUsername, password: regPassword }),
        200,
        'T4-01 member login',
      );

      // Vault is OFF, member binds 2FA on profile
      const bound = await enrollAndConfirm2fa(regClient, regPassword);
      const status = await regClient.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);
      assert.equal(status.json.enabled, false);

      // Member logs out and forgets password (mail disabled)
      assertStatus(await regClient.post('/api/v1/auth/logout', {}), 200);
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const opts = await anon.get('/api/v1/auth/recovery/options');
      assertStatus(opts, 200);
      assert.equal(opts.json.mailEnabled, false);
      assert.equal(opts.json.twoFactorConfigured, true);

      const newPassword = 'RecoveredSelfReg!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: regUsername,
          code: (await bound.totp.nextCode()).code,
          recovery: false,
          newPassword,
        }),
        204,
        'T4-01 2FA password reset',
      );

      // Old password fails, new password enters library
      assertProblem(
        await anon.post('/api/v1/auth/login', { username: regUsername, password: regPassword }),
        401,
        'BAD_CREDENTIALS',
      );
      assertStatus(
        await anon.post('/api/v1/auth/login', { username: regUsername, password: newPassword }),
        200,
        'T4-01 login with new password',
      );
      assertStatus(await anon.get('/api/v1/books'), 200, 'T4-01 access library');
    } finally {
      await setRegistrationEnabled(owner.client, false);
    }
  });

  test('T4-02: Org security rollout: OWNER toggles Login 2FA ON/OFF, ADMIN view-only, bound verify & unbound inline enroll', async () => {
    if (!owner) owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);

    const admin = await createActivatedUser(owner.client, { role: 'ADMIN', username: uniqueUsername('t4_02_adm') });
    const adminBound = await enrollAndConfirm2fa(admin.client, admin.password);
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_02_mem') });

    // Owner enables Login 2FA
    await setLogin2faPolicy(owner.client, true);
    try {
      // Bound ADMIN signs in with 2FA and sees policy enabled (cannot edit)
      const { client: adminSess } = await loginWith2fa(baseUrl, admin.username, admin.password, adminBound.totp);
      const adminView = await adminSess.get('/api/v1/users/login-two-factor-policy');
      assertStatus(adminView, 200);
      assert.equal(adminView.json.enabled, true);
      assertProblem(
        await adminSess.put('/api/v1/users/login-two-factor-policy', {
          enabled: false,
          revision: adminView.json.revision,
        }),
        403,
      );

      // Unbound MEMBER signs in -> inline enrollment -> authenticated
      const memSess1 = new HttpClient(baseUrl);
      await memSess1.refreshCsrf();
      const s1 = await memSess1.post('/api/v1/auth/login', { username: member.username, password: member.password });
      assertStatus(s1, 200);
      const enrolled = await completeInlineLogin2faEnrollment(memSess1, s1.json);
      assertStatus(await memSess1.get('/api/v1/books'), 200);
      assertStatus(await memSess1.post('/api/v1/auth/logout', {}), 200);

      // Member signs back in -> prompted for OTP verify (not enrollment)
      const { client: memSess2 } = await loginWith2fa(baseUrl, member.username, member.password, enrolled.totp);
      assertStatus(await memSess2.get('/api/v1/auth/session'), 200);

      // Owner disables Login 2FA -> member signs in directly
      await setLogin2faPolicy(owner.client, false);
      const directSess = new HttpClient(baseUrl);
      await directSess.refreshCsrf();
      const directRes = await directSess.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(directRes, 200);
      assert.equal(directRes.json.requiresTwoFactor, undefined);
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T4-03: Hybrid Mail + 2FA recovery lifecycle for Alice (mail+2FA) and Bob (2FA-only)', async () => {
    if (!owner) owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);
    smtp.clear();

    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const alice = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_03_alice') });
      const aliceBound = await enrollAndConfirm2fa(alice.client, alice.password);
      const aliceEmail = `${alice.username}@humite.local`;
      await bindRecoveryEmailViaSmtp(alice.client, smtp, aliceEmail, alice.password);

      const bob = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_03_bob') });
      const bobBound = await enrollAndConfirm2fa(bob.client, bob.password);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();

      // Alice attempts 2FA reset -> blocked because mail enabled + email bound
      assertProblem(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: alice.username,
          code: (await aliceBound.totp.nextCode()).code,
          recovery: false,
          newPassword: 'AliceBlocked!2026',
        }),
        [400, 401, 403],
      );

      // Alice recovers via email link
      const countBefore = smtp.messages.length;
      assertStatus(await anon.post('/api/v1/auth/recovery/request', { email: aliceEmail }), 200);
      const resetMsg = await smtp.waitForMessage(
        (m, idx = smtp.messages.indexOf(m)) =>
          idx >= countBefore && m.rcptTo.includes(aliceEmail) && Boolean(extractRecoveryToken(m, 'reset')),
      );
      const aliceNewPass = 'AliceEmailNew!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/reset', {
          token: extractRecoveryToken(resetMsg, 'reset'),
          password: aliceNewPass,
        }),
        200,
      );

      // Bob has no email -> recovers via 2FA
      const bobNewPass = 'BobTwoFaNew!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username: bob.username,
          code: (await bobBound.totp.nextCode()).code,
          recovery: false,
          newPassword: bobNewPass,
        }),
        204,
      );

      // Both sign in with their new passwords
      const aliceLogin = new HttpClient(baseUrl);
      await aliceLogin.refreshCsrf();
      assertStatus(await aliceLogin.post('/api/v1/auth/login', { username: alice.username, password: aliceNewPass }), 200);

      const bobLogin = new HttpClient(baseUrl);
      await bobLogin.refreshCsrf();
      assertStatus(await bobLogin.post('/api/v1/auth/login', { username: bob.username, password: bobNewPass }), 200);
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });

  test('T4-04: Vault + Login 2FA defense-in-depth, encrypted object ops, Vault lock, and profile 2FA rebind', async () => {
    if (!owner) owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);

    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_04') });
    const first = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    await setVaultPolicy(owner.client, true);
    try {
      // Login step 1 + step 2
      const { client } = await loginWith2fa(baseUrl, member.username, member.password, first.totp);

      // Vault still requires separate step-up
      assertProblem(await client.post('/api/v1/vault/key/open', {}), 403, 'TWO_FACTOR_REQUIRED');
      assertStatus(
        await client.post('/api/v1/auth/two-factor/verify', {
          code: (await first.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );
      const openRes = await client.post('/api/v1/vault/key/open', {});
      assertStatus(openRes, 200, 'T4-04 open vault key');
      assertNoStore(openRes, 'T4-04 open vault key');

      // Upload & read encrypted object, then lock vault
      const objId = crypto.randomUUID();
      assertStatus(
        await client.post(`/api/v1/vault/objects/${objId}`, {
          manifest: JSON.stringify({ name: 'secret-note.bin' }),
          state: JSON.stringify({ v: 1 }),
          chunkCount: 1,
        }),
        204,
      );
      const cipherBytes = crypto.randomBytes(48);
      assertStatus(
        await client.rawRequest('PUT', `/api/v1/vault/objects/${objId}/chunks/0`, {
          headers: { 'Content-Type': 'application/octet-stream' },
          rawBody: cipherBytes,
        }),
        204,
      );
      assertStatus(await client.post('/api/v1/auth/two-factor/lock', {}), 204);
      assertProblem(await client.get('/api/v1/vault/objects'), 403, 'TWO_FACTOR_REQUIRED');

      // Rebind 2FA on profile
      assertStatus(
        await client.post('/api/v1/auth/two-factor/reset', {
          password: member.password,
          code: (await first.totp.nextCode()).code,
          recovery: false,
        }),
        204,
      );
      const second = await enrollAndConfirm2fa(client, member.password);

      // Old backup code fails on Login 2FA and Vault
      const reLogin = new HttpClient(baseUrl);
      await reLogin.refreshCsrf();
      assertStatus(await reLogin.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);
      assertProblem(
        await reLogin.post('/api/v1/auth/login/two-factor/verify', {
          code: first.recoveryCodes[0],
          recovery: true,
        }),
        [400, 401],
      );

      // New secret unlocks both Login 2FA and Vault
      assertStatus(
        await reLogin.post('/api/v1/auth/login/two-factor/verify', {
          code: (await second.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );
      assertStatus(
        await reLogin.post('/api/v1/auth/two-factor/verify', {
          code: (await second.totp.nextCode()).code,
          recovery: false,
        }),
        200,
      );
      assertStatus(await reLogin.get('/api/v1/vault/objects'), 200);
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPolicy(owner.client, false);
    }
  });

  test('T4-06: Delegated vault.use revocation + temp password 428 + inline 2FA enroll + locale switching + 2FA recovery', async () => {
    if (!owner) owner = await ensureOwnerSession(baseUrl, target);
    await resetGlobalPoliciesToBaseline(owner.client, smtp.port);

    await setVaultPermission(owner.client, 'MEMBER', false);
    await setLogin2faPolicy(owner.client, true);
    try {
      const username = uniqueUsername('t4_06');
      const createRes = await owner.client.post('/api/v1/users', {
        username,
        displayName: 'Delegated Flow Member',
        role: 'MEMBER',
      });
      assertStatus(createRes, 200);
      const tempPass = createRes.json.temporaryPassword;

      const client = new HttpClient(baseUrl, { locale: 'en' });
      await client.refreshCsrf();
      const s1 = await client.post('/api/v1/auth/login', { username, password: tempPass });
      assertStatus(s1, 200);
      const enrolled = await completeInlineLogin2faEnrollment(client, s1.json);

      // Must change temporary password first (428 on /books)
      assertProblem(await client.get('/api/v1/books'), 428, 'PASSWORD_CHANGE_REQUIRED');

      const permPass = 'DelegatedPerm!2026';
      assertStatus(
        await client.put('/api/v1/auth/password', { currentPassword: tempPass, newPassword: permPass }),
        200,
      );

      // Library works, Vault is 403 PERMISSION_DENIED
      assertStatus(await client.get('/api/v1/books'), 200);
      assertProblem(await client.post('/api/v1/vault/key/open', {}), 403, 'PERMISSION_DENIED');

      // Locale preference works
      assertStatus(await client.put('/api/v1/auth/preferences', { preferredLanguage: 'zh-CN' }), 200);

      // Profile 2FA status works and email-less 2FA recovery works
      const status = await client.get('/api/v1/auth/two-factor/status');
      assertStatus(status, 200);
      assert.equal(status.json.bound, true);

      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      const recoveredPass = 'DelegatedRecovered!2026';
      assertStatus(
        await anon.post('/api/v1/auth/recovery/two-factor/reset', {
          username,
          code: (await enrolled.totp.nextCode()).code,
          recovery: false,
          newPassword: recoveredPass,
        }),
        204,
      );

      const { client: finalClient } = await loginWith2fa(baseUrl, username, recoveredPass, enrolled.totp);
      assertStatus(await finalClient.get('/api/v1/auth/session'), 200);
    } finally {
      await setLogin2faPolicy(owner.client, false);
      await setVaultPermission(owner.client, 'MEMBER', true);
    }
  });
});
