import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { HttpClient, assertStatus } from './http-client.mjs';
import { extractRecoveryToken } from './mock-smtp.mjs';
import { TotpStepCursor, parseOtpAuthUri } from './totp.mjs';

export function uniqueUsername(prefix = 'e2e') {
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  const suffix = crypto.randomBytes(4).toString('hex');
  return `${cleanPrefix}_${suffix}`.slice(0, 60);
}

export async function ensureOwnerSession(baseUrl, targetConfig, { locale = 'en' } = {}) {
  const client = new HttpClient(baseUrl, { locale });
  const statusRes = await client.get('/api/v1/auth/setup-status');
  assertStatus(statusRes, 200, 'setup-status');

  if (!statusRes.json.initialized) {
    await client.refreshCsrf();
    const setupRes = await client.post('/api/v1/auth/setup', {
      username: targetConfig.ownerUsername,
      displayName: targetConfig.ownerDisplayName || 'E2E Site Owner',
      password: targetConfig.ownerPassword,
    });
    assertStatus(setupRes, 200, 'owner setup');
    return {
      client,
      user: setupRes.json,
      username: targetConfig.ownerUsername,
      password: targetConfig.ownerPassword,
      freshlyBootstrapped: true,
    };
  }

  await client.refreshCsrf();
  const loginRes = await client.post('/api/v1/auth/login', {
    username: targetConfig.ownerUsername,
    password: targetConfig.ownerPassword,
  });
  assertStatus(loginRes, 200, 'owner login');
  if (loginRes.json?.requiresTwoFactor) {
    throw new Error(
      `External owner account "${targetConfig.ownerUsername}" already has Login 2FA enabled; cannot auto-login without secret.`,
    );
  }
  return {
    client,
    user: loginRes.json,
    username: targetConfig.ownerUsername,
    password: targetConfig.ownerPassword,
    freshlyBootstrapped: false,
  };
}

export async function createActivatedUser(
  ownerClient,
  {
    username = uniqueUsername('user'),
    displayName = 'E2E Test User',
    role = 'MEMBER',
    password = 'HumiteUser!2026',
    locale = 'en',
  } = {},
) {
  const createRes = await ownerClient.post('/api/v1/users', {
    username,
    displayName,
    role,
  });
  assertStatus(createRes, 200, `createUser(${username})`);
  const { user, temporaryPassword } = createRes.json;
  assert.ok(temporaryPassword, 'Expected temporaryPassword from POST /api/v1/users');

  const client = new HttpClient(ownerClient.baseUrl, { locale });
  await client.refreshCsrf();
  const loginRes = await client.post('/api/v1/auth/login', {
    username,
    password: temporaryPassword,
  });
  assertStatus(loginRes, 200, `tempLogin(${username})`);

  let totp = null;
  let recoveryCodes = [];
  if (loginRes.json?.requiresTwoFactor) {
    const enrolled = await completeInlineLogin2faEnrollment(client, loginRes.json);
    totp = enrolled.totp;
    recoveryCodes = enrolled.recoveryCodes;
  }

  const pwdRes = await client.put('/api/v1/auth/password', {
    currentPassword: temporaryPassword,
    newPassword: password,
  });
  assertStatus(pwdRes, 200, `activatePassword(${username})`);

  return {
    user: pwdRes.json,
    id: user.id,
    username,
    displayName,
    role,
    password,
    client,
    totp,
    recoveryCodes,
  };
}

export async function completeInlineLogin2faEnrollment(client, challengeBody) {
  assert.equal(challengeBody.requiresTwoFactor, true, 'Expected requiresTwoFactor=true');
  assert.equal(challengeBody.bound, false, 'Expected bound=false for inline enrollment');
  assert.equal(challengeBody.enrollmentRequired, true, 'Expected enrollmentRequired=true');

  const enrollRes = await client.post('/api/v1/auth/login/two-factor/enrollment', {});
  assertStatus(enrollRes, 200, 'inline login 2FA enrollment');
  const { id, secret, uri } = enrollRes.json;
  const parsed = parseOtpAuthUri(uri);
  assert.equal(parsed.secret, secret, 'otpauth URI secret mismatch');

  const totp = new TotpStepCursor(secret);
  const { code } = await totp.nextCode();
  const confirmRes = await client.post('/api/v1/auth/login/two-factor/confirm', { id, code });
  assertStatus(confirmRes, 200, 'inline login 2FA confirm');
  assert.ok(Array.isArray(confirmRes.json.recoveryCodes) && confirmRes.json.recoveryCodes.length === 10);

  return {
    totp,
    secret,
    uri,
    recoveryCodes: confirmRes.json.recoveryCodes,
    user: confirmRes.json.user,
  };
}

export async function enrollAndConfirm2fa(client, currentPassword) {
  const enrollRes = await client.post('/api/v1/auth/two-factor/enrollment', {
    password: currentPassword,
  });
  assertStatus(enrollRes, 200, 'two-factor enrollment');
  const { id, secret, uri, expiresAt } = enrollRes.json;
  assert.ok(id, 'Expected enrollment id');
  assert.ok(secret, 'Expected enrollment secret');
  assert.ok(uri?.startsWith('otpauth://totp/'), 'Expected otpauth://totp/ URI');
  assert.ok(expiresAt > Date.now(), 'Expected future enrollment expiresAt');

  const parsed = parseOtpAuthUri(uri);
  assert.equal(parsed.secret, secret, 'Parsed URI secret mismatch');

  const totp = new TotpStepCursor(secret);
  const { code } = await totp.nextCode();
  const confirmRes = await client.post('/api/v1/auth/two-factor/confirm', { id, code });
  assertStatus(confirmRes, 200, 'two-factor confirm');
  const { recoveryCodes } = confirmRes.json;
  assert.equal(recoveryCodes?.length, 10, 'Expected 10 recovery codes');

  return {
    id,
    secret,
    uri,
    totp,
    recoveryCodes,
  };
}

export async function loginWith2fa(baseUrl, username, password, totpOrCode, { recovery = false, locale = 'en' } = {}) {
  const client = new HttpClient(baseUrl, { locale });
  await client.refreshCsrf();
  const step1 = await client.post('/api/v1/auth/login', { username, password });
  assertStatus(step1, 200, `login step1 (${username})`);
  assert.equal(step1.json.requiresTwoFactor, true, 'Expected requiresTwoFactor=true');
  assert.equal(step1.json.bound, true, 'Expected bound=true');

  const code = typeof totpOrCode === 'string' ? totpOrCode : (await totpOrCode.nextCode()).code;
  const step2 = await client.post('/api/v1/auth/login/two-factor/verify', { code, recovery });
  assertStatus(step2, 200, `login step2 verify (${username})`);
  return { client, user: step2.json, step1: step1.json, step2 };
}

export async function setVaultPolicy(ownerClient, enabled) {
  const getRes = await ownerClient.get('/api/v1/users/vault-policy');
  assertStatus(getRes, 200, 'get vault-policy');
  if (getRes.json.enabled === enabled) {
    return getRes.json;
  }
  const putRes = await ownerClient.put('/api/v1/users/vault-policy', {
    enabled,
    revision: getRes.json.revision,
  });
  assertStatus(putRes, 200, `set vault-policy(${enabled})`);
  return putRes.json;
}

export async function setLogin2faPolicy(ownerClient, enabled) {
  const getRes = await ownerClient.get('/api/v1/users/login-two-factor-policy');
  assertStatus(getRes, 200, 'get login-two-factor-policy');
  if (getRes.json.enabled === enabled) {
    return getRes.json;
  }
  const putRes = await ownerClient.put('/api/v1/users/login-two-factor-policy', {
    enabled,
    revision: getRes.json.revision,
  });
  assertStatus(putRes, 200, `set login-two-factor-policy(${enabled})`);
  return putRes.json;
}

export async function setRegistrationEnabled(ownerClient, registrationEnabled) {
  const putRes = await ownerClient.put('/api/v1/users/security-settings', {
    registrationEnabled,
  });
  assertStatus(putRes, 200, `set registrationEnabled(${registrationEnabled})`);
  return putRes.json;
}

export async function setPasswordPolicy(
  ownerClient,
  policy = {
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  },
) {
  const putRes = await ownerClient.put('/api/v1/users/password-policy', policy);
  assertStatus(putRes, 200, 'set password-policy');
  return putRes.json;
}

const VAULT_PERMISSION_CODES = ['vault.use', 'vault.read', 'vault.upload', 'vault.delete'];

export async function setVaultPermission(ownerClient, role, granted) {
  assert.ok(role === 'ADMIN' || role === 'MEMBER', `Role must be ADMIN or MEMBER, got ${role}`);
  const getRes = await ownerClient.get('/api/v1/role-permissions');
  assertStatus(getRes, 200, 'get role-permissions');
  const current = getRes.json;

  const nextGrants = {
    ADMIN: [...(current.grants.ADMIN || [])],
    MEMBER: [...(current.grants.MEMBER || [])],
  };

  const targetList = new Set(nextGrants[role]);
  if (granted) {
    for (const code of VAULT_PERMISSION_CODES) targetList.add(code);
  } else {
    for (const code of VAULT_PERMISSION_CODES) targetList.delete(code);
  }
  nextGrants[role] = Array.from(targetList);

  const putRes = await ownerClient.put('/api/v1/role-permissions', {
    revision: current.revision,
    grants: nextGrants,
  });
  assertStatus(putRes, 200, `setVaultPermission(${role}, ${granted})`);
  return putRes.json;
}

export async function configureMockMail(
  ownerClient,
  smtpPort,
  { enabled = true, publicUrl = ownerClient.baseUrl } = {},
) {
  const putRes = await ownerClient.put('/api/v1/mail/settings', {
    enabled,
    host: '127.0.0.1',
    port: Number(smtpPort) || 2525,
    security: 'LOCAL',
    username: '',
    password: '',
    sender: 'noreply@humite.local',
    publicUrl,
    passwordConfigured: false,
  });
  assertStatus(putRes, 200, `configureMockMail(enabled=${enabled})`);
  return putRes.json;
}

export async function bindRecoveryEmailViaSmtp(client, smtpServer, email, password) {
  const countBefore = smtpServer.messages.length;
  const bindRes = await client.post('/api/v1/auth/recovery-email', { email, password });
  assertStatus(bindRes, 200, `request recovery email bind (${email})`);

  const msg = await smtpServer.waitForMessage(
    (m, idx = smtpServer.messages.indexOf(m)) =>
      idx >= countBefore &&
      m.rcptTo.some((r) => r.toLowerCase() === email.toLowerCase()) &&
      Boolean(extractRecoveryToken(m, 'bind')),
  );
  const token = extractRecoveryToken(msg, 'bind');
  assert.ok(token, `Expected /recover#bind=<token> in email body: ${msg.text}`);

  const anon = client.cloneEmpty();
  await anon.refreshCsrf();
  const verifyRes = await anon.post('/api/v1/auth/recovery/verify', { token });
  assertStatus(verifyRes, 200, `verify recovery bind (${email})`);

  const getEmailRes = await client.get('/api/v1/auth/recovery-email');
  assertStatus(getEmailRes, 200, 'get bound recovery email');
  assert.equal(getEmailRes.json.email, email.toLowerCase());
  return token;
}

export async function resetGlobalPoliciesToBaseline(ownerClient, smtpPort = 2525) {
  await setLogin2faPolicy(ownerClient, false);
  await setVaultPolicy(ownerClient, false);
  await setRegistrationEnabled(ownerClient, false);
  await setPasswordPolicy(ownerClient, {
    minLength: 8,
    requireUppercase: false,
    requireLowercase: false,
    requireDigit: false,
    requireSpecial: false,
  });
  await configureMockMail(ownerClient, smtpPort, { enabled: false });
  await setVaultPermission(ownerClient, 'MEMBER', true);
  await setVaultPermission(ownerClient, 'ADMIN', true);
}

export async function optionalSpaRouteSmoke(route) {
  const webUrl = (process.env.HUMITE_E2E_WEB_URL || '').replace(/\/+$/, '');
  if (!webUrl) return null;
  const res = await fetch(`${webUrl}${route}`, { redirect: 'manual' });
  assert.equal(res.status, 200, `SPA route ${route} expected HTTP 200, got ${res.status}`);
  const html = await res.text();
  assert.ok(html.toLowerCase().includes('<html') || html.toLowerCase().includes('<!doctype html'), `SPA route ${route} did not return HTML`);
  return html;
}
