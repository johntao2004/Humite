import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { getTargetConfig } from '../lib/config.mjs';
import { createActivatedUser, ensureOwnerSession, uniqueUsername } from '../lib/fixtures.mjs';
import { HttpClient, assertProblem, assertStatus } from '../lib/http-client.mjs';

const target = getTargetConfig();

describe('Tier 2 Unconfigured Encryption Key Boot (T2-E3)', () => {
  let baseUrl;
  let owner;
  let twoFactorConfigured = false;
  let skipped = false;

  before(async () => {
    baseUrl = target.baseUrl;
    assert.ok(baseUrl, 'HUMITE_E2E_BASE_URL must be set (or run via tests/e2e-2fa/run.mjs)');

    const setupProbe = new HttpClient(baseUrl);
    const setupRes = await setupProbe.get('/api/v1/auth/setup-status');
    assertStatus(setupRes, 200, 'unconfigured-key setup-status probe');

    if (setupRes.json?.initialized) {
      const optsProbe = await setupProbe.get('/api/v1/auth/recovery/options');
      assertStatus(optsProbe, 200, 'unconfigured-key recovery/options probe');
      twoFactorConfigured = Boolean(optsProbe.json?.twoFactorConfigured);
      if (twoFactorConfigured && process.env.HUMITE_E2E_ALLOW_SKIP_UNCONFIGURED === '1') {
        skipped = true;
        return;
      }
    }

    owner = await ensureOwnerSession(baseUrl, target);
    const optsAfter = await setupProbe.get('/api/v1/auth/recovery/options');
    assertStatus(optsAfter, 200, 'unconfigured-key recovery/options');
    twoFactorConfigured = Boolean(optsAfter.json?.twoFactorConfigured);
    if (twoFactorConfigured && process.env.HUMITE_E2E_ALLOW_SKIP_UNCONFIGURED === '1') {
      skipped = true;
    }
  });

  test('T2-E3: Blank HUMITE_TWO_FACTOR_ENCRYPTION_KEY reports configured=false and rejects enable/enroll with 409 TWO_FACTOR_UNCONFIGURED', async (t) => {
    if (skipped) {
      t.skip('External target already has HUMITE_TWO_FACTOR_ENCRYPTION_KEY configured (twoFactorConfigured=true)');
      return;
    }

    const anon = new HttpClient(baseUrl);
    const opts = await anon.get('/api/v1/auth/recovery/options');
    assertStatus(opts, 200, 'T2-E3 recovery options');
    assert.equal(opts.json.twoFactorConfigured, false);

    const policyGet = await owner.client.get('/api/v1/users/login-two-factor-policy');
    assertStatus(policyGet, 200, 'T2-E3 policy get');
    assert.equal(policyGet.json.configured, false);
    assert.equal(policyGet.json.enabled, false);

    const enableLogin2fa = await owner.client.put('/api/v1/users/login-two-factor-policy', {
      enabled: true,
      revision: policyGet.json.revision,
    });
    assertProblem(enableLogin2fa, 409, 'TWO_FACTOR_UNCONFIGURED', 'T2-E3 enable login 2FA without key');

    const member = await createActivatedUser(owner.client, { role: 'MEMBER', username: uniqueUsername('t2e3') });
    const statusRes = await member.client.get('/api/v1/auth/two-factor/status');
    assertStatus(statusRes, 200, 'T2-E3 member 2FA status');
    assert.equal(statusRes.json.configured, false);
    assert.equal(statusRes.json.bound, false);

    const enrollRes = await member.client.post('/api/v1/auth/two-factor/enrollment', {
      password: member.password,
    });
    assertProblem(enrollRes, 409, 'TWO_FACTOR_UNCONFIGURED', 'T2-E3 account enrollment without key');
  });
});
