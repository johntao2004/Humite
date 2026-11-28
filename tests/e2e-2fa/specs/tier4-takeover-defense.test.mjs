import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import {
  createActivatedUser,
  enrollAndConfirm2fa,
  ensureOwnerSession,
  loginWith2fa,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer } from '../lib/mock-smtp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

// Isolated JVM boot group: verifies 8-attempt IP/user saturation without colliding with other Tier 4 tests.
describe('Tier 4 Account Takeover Defense — Isolated Boot (1 scenario)', () => {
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

  test('T4-05: Account takeover defense: 8x attacker lockout without disrupting victim, victim 2FA reset revokes session, disabled mid-pending-2FA', async () => {
    const victim = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_05_v') });
    const victimBound = await enrollAndConfirm2fa(victim.client, victim.password);

    const helper = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_05_h') });
    const helperBound = await enrollAndConfirm2fa(helper.client, helper.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      // Victim has an active authenticated session
      const { client: victimSess } = await loginWith2fa(baseUrl, victim.username, victim.password, victimBound.totp);
      assertStatus(await victimSess.get('/api/v1/auth/session'), 200);

      // Attacker sends 7 failed 2FA reset attempts against helper (ipKey=7, helper DB attempts=7)
      const attacker = new HttpClient(baseUrl);
      await attacker.refreshCsrf();
      for (let i = 0; i < 7; i += 1) {
        assertProblem(
          await attacker.post('/api/v1/auth/recovery/two-factor/reset', {
            username: helper.username,
            code: helperBound.totp.wrongCode(),
            recovery: false,
            newPassword: 'AttackerPass!2026',
          }),
          [400, 401],
          null,
          `T4-05 attacker fail #${i + 1}`,
        );
      }

      // Victim active session still gets 200 and victim's old password still passes step 1
      assertStatus(await victimSess.get('/api/v1/auth/session'), 200);
      const victimOldProbe = new HttpClient(baseUrl);
      await victimOldProbe.refreshCsrf();
      const oldPassStep1 = await victimOldProbe.post('/api/v1/auth/login', {
        username: victim.username,
        password: victim.password,
      });
      assertStatus(oldPassStep1, 200, 'T4-05 victim old password still valid before reset');
      assert.equal(oldPassStep1.json.requiresTwoFactor, true);
      assertStatus(await victimOldProbe.post('/api/v1/auth/login/two-factor/cancel', {}), 204);

      // Victim completes legitimate 2FA password reset (204, ipKey stays 7)
      const victimNewPass = 'VictimSafePass!2026';
      assertStatus(
        await attacker.post('/api/v1/auth/recovery/two-factor/reset', {
          username: victim.username,
          code: (await victimBound.totp.nextCode()).code,
          recovery: false,
          newPassword: victimNewPass,
        }),
        204,
        'T4-05 victim legitimate 2FA reset',
      );

      // Victim's old session receives 401 and old password fails
      assertProblem(await victimSess.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
      const oldPassRetry = new HttpClient(baseUrl);
      await oldPassRetry.refreshCsrf();
      assertProblem(
        await oldPassRetry.post('/api/v1/auth/login', {
          username: victim.username,
          password: victim.password,
        }),
        401,
        'BAD_CREDENTIALS',
        'T4-05 victim old password invalidated',
      );

      // Victim signs in with new password + 2FA (200)
      const { client: victimFresh } = await loginWith2fa(baseUrl, victim.username, victimNewPass, victimBound.totp);
      assertStatus(await victimFresh.get('/api/v1/auth/session'), 200);

      // Attacker sends 8th failed attempt on helper (ipKey=8) -> 9th attempt (even with valid code) returns 429
      assertProblem(
        await attacker.post('/api/v1/auth/recovery/two-factor/reset', {
          username: helper.username,
          code: helperBound.totp.wrongCode(),
          recovery: false,
          newPassword: 'AttackerPass!2026',
        }),
        [400, 401],
        null,
        'T4-05 attacker fail #8',
      );
      assertProblem(
        await attacker.post('/api/v1/auth/recovery/two-factor/reset', {
          username: helper.username,
          code: (await helperBound.totp.nextCode()).code,
          recovery: false,
          newPassword: 'AttackerPass!2026',
        }),
        429,
        ['TWO_FACTOR_RATE_LIMITED', 'RECOVERY_RATE_LIMITED'],
        'T4-05 9th attempt blocked with 429',
      );

      // Victim's new active session stays 200
      assertStatus(await victimFresh.get('/api/v1/auth/session'), 200);

      // Disabling a user mid-pending-2FA blocks step 2
      const targetUser = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t4_05_d') });
      assert.ok(targetUser.totp, 'targetUser should already have inline-enrolled TOTP');
      const midClient = new HttpClient(baseUrl);
      await midClient.refreshCsrf();
      assertStatus(
        await midClient.post('/api/v1/auth/login', { username: targetUser.username, password: targetUser.password }),
        200,
      );
      assertStatus(await owner.client.patch(`/api/v1/users/${targetUser.id}/status`, {}), 200);
      assertProblem(
        await midClient.post('/api/v1/auth/login/two-factor/verify', {
          code: (await targetUser.totp.nextCode()).code,
          recovery: false,
        }),
        [401, 403, 409],
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });
});
