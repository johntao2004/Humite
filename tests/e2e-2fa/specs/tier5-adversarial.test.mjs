import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import {
  createActivatedUser,
  enrollAndConfirm2fa,
  ensureOwnerSession,
  loginWith2fa,
  optionalSpaRouteSmoke,
  resetGlobalPoliciesToBaseline,
  setLogin2faPolicy,
  uniqueUsername,
} from '../lib/fixtures.mjs';
import { HttpClient, assertNoStore, assertProblem, assertStatus } from '../lib/http-client.mjs';
import { MockSmtpServer } from '../lib/mock-smtp.mjs';
import { TotpStepCursor } from '../lib/totp.mjs';

const target = getTargetConfig();
let baseUrl;
let owner;
let smtp;

function snapshotClient(source) {
  const clone = new HttpClient(source.baseUrl, { locale: source.locale });
  for (const [k, v] of source.jar.cookies.entries()) {
    clone.jar.set(k, v);
  }
  clone.csrfToken = source.csrfToken;
  clone.csrfHeaderName = source.csrfHeaderName;
  return clone;
}

describe('Tier 5 — White-Box Adversarial Concurrency & Edge-Case Hardening (4 scenarios)', () => {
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

  test('T5-01: Concurrent /login/two-factor/verify sharing one PendingTwoFactorLogin session yields [200, 401] and burns only 1 recovery code', async () => {
    await optionalSpaRouteSmoke('/recover');
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t5_01') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);
    const codeA = bound.recoveryCodes[0];
    const codeB = bound.recoveryCodes[1];

    await setLogin2faPolicy(owner.client, true);
    try {
      const pending = new HttpClient(baseUrl);
      await pending.refreshCsrf();
      const step1 = await pending.post('/api/v1/auth/login', {
        username: member.username,
        password: member.password,
      });
      assertStatus(step1, 200, 'T5-01 login step 1');
      assert.equal(step1.json.requiresTwoFactor, true);
      assert.ok(pending.jar.get('HUMITE_SESSION'), 'Expected pending HUMITE_SESSION cookie');

      const snapA = snapshotClient(pending);
      const snapB = snapshotClient(pending);

      const [resA, resB] = await Promise.all([
        snapA.rawRequest('POST', '/api/v1/auth/login/two-factor/verify', {
          body: { code: codeA, recovery: true },
        }),
        snapB.rawRequest('POST', '/api/v1/auth/login/two-factor/verify', {
          body: { code: codeB, recovery: true },
        }),
      ]);

      const pairs = [
        { res: resA, client: snapA, code: codeA },
        { res: resB, client: snapB, code: codeB },
      ].sort((x, y) => x.res.status - y.res.status);

      assert.equal(pairs[0].res.status, 200, `Expected one 200, got [${resA.status}, ${resB.status}]`);
      assertNoStore(pairs[0].res, 'T5-01 winning verify');
      assertProblem(pairs[1].res, 401, 'TWO_FACTOR_LOGIN_REQUIRED', 'T5-01 losing concurrent verify');

      // Winning session is authenticated; losing session stays unauthenticated
      assertStatus(await pairs[0].client.get('/api/v1/auth/session'), 200, 'T5-01 winning session active');
      assertProblem(await pairs[1].client.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED', 'T5-01 losing session denied');

      // Only ONE recovery code was burned: the code from the losing request MUST still work in a fresh login!
      const winningCode = pairs[0].code;
      const losingCode = pairs[1].code;

      const { client: freshByLosingCode } = await loginWith2fa(baseUrl, member.username, member.password, losingCode, { recovery: true });
      assertStatus(await freshByLosingCode.get('/api/v1/auth/session'), 200, 'T5-01 unburned code still works');

      // Winning code MUST be consumed
      const reuseClient = new HttpClient(baseUrl);
      await reuseClient.refreshCsrf();
      assertStatus(await reuseClient.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);
      assertProblem(
        await reuseClient.post('/api/v1/auth/login/two-factor/verify', { code: winningCode, recovery: true }),
        400,
        'TWO_FACTOR_INVALID',
        'T5-01 winning code consumed',
      );
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T5-02: Concurrent /login/two-factor/verify vs /cancel sharing one PendingTwoFactorLogin never returns [200, 204]', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t5_02') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    await setLogin2faPolicy(owner.client, true);
    try {
      const pending = new HttpClient(baseUrl);
      await pending.refreshCsrf();
      assertStatus(await pending.post('/api/v1/auth/login', { username: member.username, password: member.password }), 200);

      const verifySnap = snapshotClient(pending);
      const cancelSnap = snapshotClient(pending);

      const [verifyRes, cancelRes] = await Promise.all([
        verifySnap.rawRequest('POST', '/api/v1/auth/login/two-factor/verify', {
          body: { code: bound.recoveryCodes[0], recovery: true },
        }),
        cancelSnap.rawRequest('POST', '/api/v1/auth/login/two-factor/cancel', {}),
      ]);

      assert.ok(
        (verifyRes.status === 200 && cancelRes.status === 401)
          || (verifyRes.status === 401 && cancelRes.status === 204),
        `Expected [200,401] or [401,204], got verify=${verifyRes.status}, cancel=${cancelRes.status}`,
      );
      if (verifyRes.status === 200) {
        assertProblem(cancelRes, 401, 'TWO_FACTOR_LOGIN_REQUIRED', 'T5-02 racing cancel rejected after verify won');
        assertStatus(await verifySnap.get('/api/v1/auth/session'), 200);
        assertProblem(await cancelSnap.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
      } else {
        assertProblem(verifyRes, 401, 'TWO_FACTOR_LOGIN_REQUIRED', 'T5-02 racing verify rejected after cancel won');
        assertNoStore(cancelRes, 'T5-02 winning cancel');
        assertProblem(await verifySnap.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
        // Recovery code was NOT burned if cancel won first
        const { client: retryClient } = await loginWith2fa(baseUrl, member.username, member.password, bound.recoveryCodes[0], { recovery: true });
        assertStatus(await retryClient.get('/api/v1/auth/session'), 200);
      }
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T5-03: Concurrent /login/two-factor/confirm sharing one unbound PendingTwoFactorLogin yields [200, 401]', async () => {
    await setLogin2faPolicy(owner.client, false);
    const unbound = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t5_03') });

    await setLogin2faPolicy(owner.client, true);
    try {
      const pending = new HttpClient(baseUrl);
      await pending.refreshCsrf();
      const loginRes = await pending.post('/api/v1/auth/login', {
        username: unbound.username,
        password: unbound.password,
      });
      assertStatus(loginRes, 200);
      assert.equal(loginRes.json.bound, false);

      const enrollRes = await pending.post('/api/v1/auth/login/two-factor/enrollment', {});
      assertStatus(enrollRes, 200, 'T5-03 inline enrollment');
      const { id, secret } = enrollRes.json;
      const totp = new TotpStepCursor(secret);
      const { code } = await totp.nextCode();

      const snapA = snapshotClient(pending);
      const snapB = snapshotClient(pending);

      const [resA, resB] = await Promise.all([
        snapA.rawRequest('POST', '/api/v1/auth/login/two-factor/confirm', { body: { id, code } }),
        snapB.rawRequest('POST', '/api/v1/auth/login/two-factor/confirm', { body: { id, code } }),
      ]);

      const pairs = [
        { res: resA, client: snapA },
        { res: resB, client: snapB },
      ].sort((x, y) => x.res.status - y.res.status);

      assert.equal(pairs[0].res.status, 200, `Expected one 200 on confirm race, got [${resA.status}, ${resB.status}]`);
      assert.equal(pairs[0].res.json?.recoveryCodes?.length, 10);
      assertNoStore(pairs[0].res, 'T5-03 winning confirm');
      assertProblem(pairs[1].res, 401, 'TWO_FACTOR_LOGIN_REQUIRED', 'T5-03 losing concurrent confirm');

      assertStatus(await pairs[0].client.get('/api/v1/auth/session'), 200);
      assertProblem(await pairs[1].client.get('/api/v1/auth/session'), 401, 'AUTH_REQUIRED');
    } finally {
      await setLogin2faPolicy(owner.client, false);
    }
  });

  test('T5-04: PASSWORD_POLICY_VIOLATION on 2FA password reset preserves failed DB attempt count without burning recovery code', async () => {
    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t5_04') });
    const bound = await enrollAndConfirm2fa(member.client, member.password);

    // Accumulate 7 failed DB attempts via account 2FA reset (does not consume recovery IP rate-limiter)
    for (let i = 0; i < 7; i += 1) {
      assertProblem(
        await member.client.post('/api/v1/auth/two-factor/reset', {
          password: member.password,
          code: bound.totp.wrongCode(),
          recovery: false,
        }),
        400,
        'TWO_FACTOR_INVALID',
        `T5-04 account reset fail #${i + 1}`,
      );
    }

    // Valid recovery code + weak password rejects with PASSWORD_POLICY_VIOLATION and must NOT clear DB attempts (7 -> 8)
    const anon = new HttpClient(baseUrl);
    await anon.refreshCsrf();
    assertProblem(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: bound.recoveryCodes[0],
        recovery: true,
        newPassword: 'short',
      }),
      400,
      'PASSWORD_POLICY_VIOLATION',
      'T5-04 weak password rejected',
    );

    // 9th attempt (attempts=8 already reached in DB) MUST be rejected with 429 TWO_FACTOR_RATE_LIMITED even with valid code
    assertProblem(
      await anon.post('/api/v1/auth/recovery/two-factor/reset', {
        username: member.username,
        code: bound.recoveryCodes[0],
        recovery: true,
        newPassword: 'ValidStrongPass!2026',
      }),
      429,
      'TWO_FACTOR_RATE_LIMITED',
      'T5-04 DB attempts preserved past PASSWORD_POLICY_VIOLATION',
    );
  });
});
