import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import {
  configureMockMail,
  createActivatedUser,
  enrollAndConfirm2fa,
  ensureOwnerSession,
  resetGlobalPoliciesToBaseline,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer } from '../lib/mock-smtp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

// Isolated JVM boot group: zero prior 2fa-reset-ip or recovery:request-ip calls.
describe('Tier 2 Rate Limits — IP/User Saturation Boundaries (2 cases)', () => {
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

  test('T2-C6: 8 failed /auth/recovery/two-factor/reset attempts -> 9th returns 429 even with valid code', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: false });
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2c6') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();

    for (let i = 0; i < 8; i += 1) {
      const res = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: bound.totp.wrongCode(),
        recovery: false,
        newPassword: 'ShouldNeverSet!2026',
      });
      assertProblem(res, [400, 401], null, `T2-C6 failed reset #${i + 1}`);
    }

    const { code } = await bound.totp.nextCode();
    const ninth = await anon.post('/api/v1/auth/recovery/two-factor/reset', {
      username: member.username,
      code,
      recovery: false,
      newPassword: 'ShouldNeverSet!2026',
    });
    assertProblem(ninth, 429, ['TWO_FACTOR_RATE_LIMITED', 'RECOVERY_RATE_LIMITED'], 'T2-C6 9th attempt 429');

    // Password remains unchanged
    const login = new HttpClient(baseUrl);
    await login.refreshCsrf();
    assertStatus(
      await login.post('/api/v1/auth/login', { username: member.username, password: member.password }),
      200,
      'T2-C6 password unchanged after rate limit',
    );
  });

  test('T2-D5: 8 calls to POST /api/v1/auth/recovery/request -> 9th returns 429 RECOVERY_RATE_LIMITED', async () => {
    await configureMockMail(owner.client, smtp.port, { enabled: true });
    try {
      const anon = new HttpClient(baseUrl);
      await anon.refreshCsrf();
      for (let i = 0; i < 8; i += 1) {
        const res = await anon.post('/api/v1/auth/recovery/request', {
          email: `ratelimit_${i}@humite.local`,
        });
        assertStatus(res, 200, `T2-D5 request #${i + 1}`);
      }

      const ninth = await anon.post('/api/v1/auth/recovery/request', {
        email: 'ratelimit_9@humite.local',
      });
      assertProblem(ninth, 429, 'RECOVERY_RATE_LIMITED', 'T2-D5 9th call rate limited');
    } finally {
      await configureMockMail(owner.client, smtp.port, { enabled: false });
    }
  });
});
