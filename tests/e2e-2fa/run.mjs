#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

import {
  SUITE_ROOT,
  createRunId,
  getTargetConfig,
  parseCliArgs,
} from './lib/config.mjs';
import { validateCatalogAndSpecs } from './lib/catalog.mjs';
import { HttpClient, assertNoStore, assertProblem, assertStatus } from './lib/http-client.mjs';
import { MockSmtpServer, extractRecoveryToken } from './lib/mock-smtp.mjs';
import { checkPostgresAvailable } from './lib/pg-harness.mjs';
import { ensureServerJar, startIsolatedServer } from './lib/server-harness.mjs';
import {
  TotpStepCursor,
  encodeBase32,
  generateTotpAtStep,
  stepForTimestamp,
} from './lib/totp.mjs';

const execFileAsync = promisify(execFile);

const SPEC_GROUPS = [
  { id: '1', tiers: ['1'], name: 'Tier 1 Feature Coverage', file: 'specs/tier1-feature-coverage.test.mjs', unconfiguredKey: false },
  { id: '2a', tiers: ['2'], name: 'Tier 2 Part 1 — Account, Vault & Recovery Boundaries', file: 'specs/tier2-part1-account-vault-recovery.test.mjs', unconfiguredKey: false },
  { id: '2b', tiers: ['2'], name: 'Tier 2 Part 2 — Recovery, Policy & Login Boundaries', file: 'specs/tier2-part2-recovery-policy-login.test.mjs', unconfiguredKey: false },
  { id: '2rl', tiers: ['2'], name: 'Tier 2 Rate Limits (T2-C6 & T2-D5)', file: 'specs/tier2-rate-limits.test.mjs', unconfiguredKey: false },
  { id: 'unconfigured', tiers: ['2', 'unconfigured'], name: 'Tier 2 Unconfigured Key Boot (T2-E3)', file: 'specs/unconfigured-key.test.mjs', unconfiguredKey: true },
  { id: '3', tiers: ['3'], name: 'Tier 3 Cross-Feature Combinations', file: 'specs/tier3-cross-feature.test.mjs', unconfiguredKey: false },
  { id: '4', tiers: ['4'], name: 'Tier 4 Real-World Scenarios (T4-01..T4-04, T4-06)', file: 'specs/tier4-real-world.test.mjs', unconfiguredKey: false },
  { id: '4b', tiers: ['4'], name: 'Tier 4 Account Takeover Defense (T4-05)', file: 'specs/tier4-takeover-defense.test.mjs', unconfiguredKey: false },
  { id: '5', tiers: ['5'], name: 'Tier 5 Adversarial Concurrency & Edge-Case Hardening', file: 'specs/tier5-adversarial.test.mjs', unconfiguredKey: false },
];

function printHelp() {
  console.log(`Humite 2FA E2E Test Suite (88 Tiers 1–4 cases + Tier 5 adversarial cases)

Usage:
  node tests/e2e-2fa/run.mjs --validate
  node tests/e2e-2fa/run.mjs [--build] [--tier=1|2|3|4|5|unconfigured] [--skip-unconfigured]
  HUMITE_E2E_BASE_URL=http://127.0.0.1:8080 node tests/e2e-2fa/run.mjs

Options:
  --validate, --dry-run   Syntax-check all ESM files, validate catalog 1:1 with specs,
                          and run local self-tests (TOTP RFC 6238, MockSmtpServer, HttpClient CSRF).
  --build                 Rebuild apps/server/target/humite-1.0.0.jar before auto-boot run.
  --tier=<list>           Comma-separated subset: 1, 2, 3, 4, 5, unconfigured.
  --skip-unconfigured     Skip the blank HUMITE_TWO_FACTOR_ENCRYPTION_KEY boot group.
  --help, -h              Show this help.
`);
}

async function listMjsFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listMjsFiles(full)));
    } else if (entry.name.endsWith('.mjs')) {
      out.push(full);
    }
  }
  return out.sort();
}

async function runSyntaxChecks() {
  const files = await listMjsFiles(SUITE_ROOT);
  for (const file of files) {
    await execFileAsync(process.execPath, ['--check', file]);
  }
  // Dynamically import all lib/*.mjs modules to verify ESM resolution.
  const libExports = new Map();
  const libFiles = files.filter((f) => f.includes(`${path.sep}lib${path.sep}`));
  for (const libFile of libFiles) {
    const mod = await import(new URL(`file://${libFile}`).href);
    libExports.set(path.resolve(libFile), new Set(Object.keys(mod)));
  }

  // Verify every import specifier & named import in specs/*.test.mjs resolves cleanly
  // without executing node:test suites during --validate.
  const specFiles = files.filter((f) => f.includes(`${path.sep}specs${path.sep}`));
  const importRegex = /import\s+(?:\{([^}]+)\}\s+from\s+)?['"]([^'"]+)['"]\s*;/g;
  for (const specFile of specFiles) {
    const src = await fs.readFile(specFile, 'utf8');
    let match;
    while ((match = importRegex.exec(src)) !== null) {
      const namedRaw = match[1] || '';
      const specifier = match[2];
      if (specifier.startsWith('node:')) continue;
      const targetPath = path.resolve(path.dirname(specFile), specifier);
      const exported = libExports.get(targetPath);
      if (!exported) {
        throw new Error(`${path.basename(specFile)}: unresolved import "${specifier}"`);
      }
      for (const token of namedRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const origName = token.split(/\s+as\s+/i)[0].trim();
        if (!exported.has(origName)) {
          throw new Error(`${path.basename(specFile)}: missing export "${origName}" in ${specifier}`);
        }
      }
    }
  }
  return files.length;
}

async function selfTestTotp() {
  // RFC 6238 Appendix B SHA-1 test vectors with secret ASCII "12345678901234567890"
  const rfcSecret = encodeBase32(Buffer.from('12345678901234567890', 'ascii'));
  assert.equal(rfcSecret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  const vectors = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ];
  for (const [unixSec, expected8] of vectors) {
    const step = Math.floor(unixSec / 30);
    assert.equal(generateTotpAtStep(rfcSecret, step, 8), expected8, `RFC 6238 8-digit mismatch at T=${unixSec}`);
    assert.equal(generateTotpAtStep(rfcSecret, step, 6), expected8.slice(-6), `RFC 6238 6-digit mismatch at T=${unixSec}`);
  }

  const cursor = new TotpStepCursor(rfcSecret);
  const c1 = await cursor.nextCode();
  const c2 = await cursor.nextCode();
  const c3 = await cursor.nextCode();
  assert.ok(c1.step < c2.step && c2.step < c3.step, 'TotpStepCursor must advance monotonically');
  const current = stepForTimestamp(Date.now());
  assert.ok(c3.step <= current + 1, 'TotpStepCursor must stay within [current-1, current+1]');

  const wrong = cursor.wrongCode();
  const validWindow = new Set(
    [-1, 0, 1]
      .filter((d) => current + d >= 0)
      .map((d) => generateTotpAtStep(rfcSecret, current + d, 6)),
  );
  assert.equal(validWindow.has(wrong), false, 'wrongCode() must exclude [current-1, current, current+1]');
}

async function sendSmtpRaw(port, mailFromCmd, rcptToCmd, rawMessage) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let buf = '';
    const steps = [
      `EHLO localhost`,
      mailFromCmd,
      rcptToCmd,
      `DATA`,
      `${rawMessage}\r\n.`,
      `QUIT`,
    ];
    let idx = 0;

    socket.on('error', reject);
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\r\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (/^\d{3}-/.test(line)) continue; // multiline 250-
        if (idx < steps.length) {
          socket.write(`${steps[idx]}\r\n`);
          idx += 1;
        } else {
          socket.end();
          resolve();
        }
      }
    });
  });
}

async function selfTestMockSmtp() {
  const smtp = new MockSmtpServer();
  const port = await smtp.start('127.0.0.1', 0);
  try {
    const bindToken = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE'; // 43 chars
    assert.equal(bindToken.length, 43);
    const body1 = Buffer.from(`Click here: http://127.0.0.1:8080/recover#bind=${bindToken}\n`, 'utf8').toString('base64');
    const raw1 = [
      'From: noreply@humite.local',
      'To: alice@humite.local',
      'Subject: Bind Recovery Email',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      body1,
    ].join('\r\n');
    await sendSmtpRaw(port, 'MAIL FROM:<noreply@humite.local>', 'RCPT TO:<alice@humite.local>', raw1);

    const msg1 = await smtp.waitForMessage((m) => m.rcptTo.includes('alice@humite.local'));
    assert.equal(extractRecoveryToken(msg1, 'bind'), bindToken);

    const resetToken = 'ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210_-ZyXwV'; // 43 chars
    assert.equal(resetToken.length, 43);
    const raw2 = [
      'From: noreply@humite.local',
      'To: bob@humite.local',
      'Subject: Reset Password',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      `Reset link: http://127.0.0.1:8080/recover#reset=3D${resetToken}`,
    ].join('\r\n');
    await sendSmtpRaw(port, 'MAIL FROM:<noreply@humite.local>', 'RCPT TO:<bob@humite.local>', raw2);

    const msg2 = await smtp.waitForMessage((m) => m.rcptTo.includes('bob@humite.local'));
    assert.equal(extractRecoveryToken(msg2, 'reset'), resetToken);

    // ESMTP parameters + raw UTF-8 + soft line break in quoted-printable body
    const esmtpToken = 'QpSoftBrkTok0123456789_-AbCdEfGhIjKlMnOpQrS'; // 43 chars
    assert.equal(esmtpToken.length, 43);
    const raw3 = [
      'From: noreply@humite.local',
      'To: esmtp@humite.local',
      'Subject: =?UTF-8?Q?Password_Reset?=',
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      `密码=E9=87=8D=E7=BD=AE: http://127.0.0.1:8080/recover#reset=3D${esmtpToken.slice(0, 15)}=\r\n${esmtpToken.slice(15)}`,
    ].join('\r\n');
    await sendSmtpRaw(
      port,
      'MAIL FROM:<noreply@humite.local> SIZE=512 BODY=8BITMIME',
      'RCPT TO:<esmtp@humite.local> NOTIFY=FAILURE',
      raw3,
    );

    const msg3 = await smtp.waitForMessage((m) => m.rcptTo.includes('esmtp@humite.local'));
    assert.equal(msg3.mailFrom, 'noreply@humite.local', 'ESMTP MAIL FROM params must not corrupt address');
    assert.deepEqual(msg3.rcptTo, ['esmtp@humite.local'], 'ESMTP RCPT TO params must not corrupt address');
    assert.ok(msg3.text.includes('密码重置'), `Expected UTF-8 QP text to include "密码重置", got: ${msg3.text}`);
    assert.equal(extractRecoveryToken(msg3, 'reset'), esmtpToken);
  } finally {
    await smtp.stop();
  }
}

async function selfTestHttpClientStub() {
  // Tiny in-process loopback HTTP stub used ONLY by --validate to verify CookieJar + CSRF rotation.
  let csrfStep = 0;
  let rotatedActionAttempts = 0;
  let always403Attempts = 0;
  let permDeniedAttempts = 0;

  const server = http.createServer((req, res) => {
    assert.equal(req.headers['x-forwarded-for'], undefined, 'HttpClient must not emit X-Forwarded-For by default');
    assert.equal(req.headers.forwarded, undefined, 'HttpClient must not emit Forwarded by default');
    assert.equal(req.headers['x-real-ip'], undefined, 'HttpClient must not emit X-Real-IP by default');

    if (req.method === 'GET' && req.url === '/api/v1/auth/csrf') {
      csrfStep += 1;
      const token = `csrf-tok-${csrfStep}`;
      res.setHeader('Set-Cookie', `XSRF-TOKEN=${token}; Path=/`);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ token, headerName: 'X-XSRF-TOKEN' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/auth/login') {
      assert.equal(req.headers['x-xsrf-token'], 'csrf-tok-1');
      res.setHeader('Set-Cookie', ['HUMITE_SESSION=sess-rotated-1; Path=/; HttpOnly', 'XSRF-TOKEN=csrf-tok-2; Path=/']);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ username: 'stub_user' }));
      return;
    }

    if (req.method === 'PUT' && req.url === '/api/v1/users/login-two-factor-policy') {
      assert.ok((req.headers.cookie || '').includes('HUMITE_SESSION=sess-rotated-1'));
      assert.equal(req.headers['x-xsrf-token'], 'csrf-tok-2');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ enabled: true, configured: true, revision: 1 }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/csrf-rotated-action') {
      rotatedActionAttempts += 1;
      if (req.headers['x-xsrf-token'] !== 'csrf-tok-3') {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/problem+json');
        res.end(JSON.stringify({ status: 403, code: 'ACCESS_DENIED', detail: 'Invalid CSRF token' }));
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ recovered: true }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/always-403-csrf') {
      always403Attempts += 1;
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/problem+json');
      res.end(JSON.stringify({ status: 403, code: 'ACCESS_DENIED', detail: 'Always denied' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/permission-denied') {
      permDeniedAttempts += 1;
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/problem+json');
      res.end(JSON.stringify({ status: 403, code: 'PERMISSION_DENIED', detail: 'Missing permission' }));
      return;
    }

    if (req.method === 'GET' && req.url === '/api/v1/problem') {
      res.statusCode = 409;
      res.setHeader('Content-Type', 'application/problem+json');
      res.end(JSON.stringify({ type: 'urn:humite:error:conflict', title: 'Conflict', status: 409, detail: 'Stale', code: 'ROLE_POLICY_CONFLICT' }));
      return;
    }

    res.statusCode = 404;
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const client = new HttpClient(baseUrl);
    await client.refreshCsrf();
    assert.equal(client.csrfToken, 'csrf-tok-1');

    const loginRes = await client.post('/api/v1/auth/login', { username: 'a', password: 'b' });
    assertStatus(loginRes, 200);
    // HttpClient automatically refreshes CSRF after /auth/login
    assert.equal(client.jar.get('HUMITE_SESSION'), 'sess-rotated-1');

    const putRes = await client.put('/api/v1/users/login-two-factor-policy', { enabled: true, revision: 0 });
    assertStatus(putRes, 200);
    assertNoStore(putRes);

    // 403 ACCESS_DENIED triggers single CSRF refresh + retry
    const recoveredRes = await client.post('/api/v1/csrf-rotated-action', { ping: 1 });
    assertStatus(recoveredRes, 200);
    assert.equal(recoveredRes.json.recovered, true);
    assert.equal(rotatedActionAttempts, 2, 'Expected 1 initial attempt + 1 CSRF retry');

    // Persistent 403 ACCESS_DENIED terminates after <= 2 attempts
    const persistentRes = await client.post('/api/v1/always-403-csrf', {});
    assertProblem(persistentRes, 403, 'ACCESS_DENIED');
    assert.equal(always403Attempts, 2, 'Persistent 403 ACCESS_DENIED must terminate after single retry');

    // Non-ACCESS_DENIED 403 does not retry
    const permRes = await client.post('/api/v1/permission-denied', {});
    assertProblem(permRes, 403, 'PERMISSION_DENIED');
    assert.equal(permDeniedAttempts, 1, 'PERMISSION_DENIED must not retry');

    // autoCsrf: false disables auto-refresh/retry
    const noCsrfRes = await client.post('/api/v1/csrf-rotated-action', {}, { autoCsrf: false });
    assertProblem(noCsrfRes, 403, 'ACCESS_DENIED');
    assert.equal(rotatedActionAttempts, 3, 'autoCsrf: false must not retry');

    const probRes = await client.get('/api/v1/problem');
    assertProblem(probRes, 409, 'ROLE_POLICY_CONFLICT');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runValidate() {
  console.log('[e2e-2fa] Running --validate pre-flight checks...');
  const fileCount = await runSyntaxChecks();
  console.log(`[e2e-2fa] Syntax & lib imports OK (${fileCount} .mjs files).`);

  const summary = await validateCatalogAndSpecs(SUITE_ROOT);
  console.log(
    `[e2e-2fa] Catalog 1:1 traceability OK — Total: ${summary.total} ` +
    `(T1: ${summary.tier1}, T2: ${summary.tier2}, T3: ${summary.tier3}, T4: ${summary.tier4}, T5: ${summary.tier5}).`,
  );

  for (const g of SPEC_GROUPS) {
    await fs.access(path.join(SUITE_ROOT, g.file));
  }
  assert.deepEqual(
    selectSpecGroups({ tiers: ['2'], skipUnconfigured: false }).map((g) => g.id),
    ['2a', '2b', '2rl', 'unconfigured'],
  );
  assert.deepEqual(
    selectSpecGroups({ tiers: ['2'], skipUnconfigured: true }).map((g) => g.id),
    ['2a', '2b', '2rl'],
  );
  assert.deepEqual(
    selectSpecGroups({ tiers: ['unconfigured'], skipUnconfigured: false }).map((g) => g.id),
    ['unconfigured'],
  );
  assert.deepEqual(
    selectSpecGroups({ tiers: ['4'], skipUnconfigured: false }).map((g) => g.id),
    ['4', '4b'],
  );
  assert.deepEqual(
    selectSpecGroups({ tiers: ['5'], skipUnconfigured: false }).map((g) => g.id),
    ['5'],
  );
  console.log(`[e2e-2fa] Runner SPEC_GROUPS (${SPEC_GROUPS.length} isolated boots) & --tier filtering OK.`);

  await selfTestTotp();
  console.log('[e2e-2fa] TOTP RFC 6238 vectors & step-cursor self-test OK.');

  await selfTestMockSmtp();
  console.log('[e2e-2fa] MockSmtpServer MIME/Base64/QP & /recover#(bind|reset) extraction self-test OK.');

  await selfTestHttpClientStub();
  console.log('[e2e-2fa] HttpClient CookieJar + CSRF rotation + Problem JSON self-test OK.');
  console.log('[e2e-2fa] VALIDATE PASSED.');
}

async function runNodeTestFile(specRelPath, extraEnv, onSpawn) {
  const fullPath = path.join(SUITE_ROOT, specRelPath);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', fullPath], {
      cwd: SUITE_ROOT,
      env: { ...process.env, ...extraEnv },
      stdio: 'inherit',
    });
    if (onSpawn) onSpawn(child);
    child.on('exit', (code, signal) => {
      if (onSpawn) onSpawn(null);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

function selectSpecGroups(opts) {
  let selected = SPEC_GROUPS;
  if (opts.tiers && opts.tiers.length > 0) {
    const wanted = new Set(opts.tiers);
    selected = SPEC_GROUPS.filter(
      (g) => wanted.has(g.id) || g.tiers.some((t) => wanted.has(t)),
    );
    if (selected.length === 0) {
      throw new Error(`No matching tiers for --tier=${opts.tiers.join(',')}`);
    }
  }
  if (opts.skipUnconfigured) {
    selected = selected.filter((g) => !g.unconfiguredKey);
  }
  return selected;
}

async function runLive(opts) {
  const target = getTargetConfig();
  const selected = selectSpecGroups(opts);

  // Always validate catalog 1:1 integrity before running live specs.
  await validateCatalogAndSpecs(SUITE_ROOT);

  let activeServer = null;
  let activeChild = null;
  let shuttingDown = false;
  const onSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`\n[e2e-2fa] Caught ${signal}; cleaning up active child & isolated server...`);
    try {
      if (activeChild && !activeChild.killed) {
        activeChild.kill('SIGTERM');
      }
      if (activeServer) {
        const srv = activeServer;
        activeServer = null;
        await srv.stop();
      }
    } catch (err) {
      console.error('[e2e-2fa] Cleanup error on signal:', err?.message || err);
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    if (target.baseUrl) {
      console.log(`[e2e-2fa] External target mode: ${target.baseUrl}`);
      for (const group of selected) {
        console.log(`\n=== Running ${group.name} (${group.file}) ===`);
        const code = await runNodeTestFile(
          group.file,
          {
            HUMITE_E2E_BASE_URL: target.baseUrl,
            HUMITE_E2E_ALLOW_SKIP_UNCONFIGURED: group.unconfiguredKey ? '1' : '0',
          },
          (child) => {
            activeChild = child;
          },
        );
        if (code !== 0) {
          process.exitCode = code;
          return;
        }
      }
      return;
    }

    // Auto-boot mode: isolated DB + isolated JVM per spec group
    await checkPostgresAvailable(target);
    const jarPath = await ensureServerJar({ forceBuild: opts.build });
    console.log(`[e2e-2fa] Auto-boot mode using JAR: ${jarPath}`);

    for (const group of selected) {
      const runId = createRunId(`t${group.id}`);
      console.log(`\n=== Booting isolated DB+JVM (${runId}) for ${group.name} ===`);
      activeServer = await startIsolatedServer({
        runId,
        pgConfig: target,
        unconfiguredKey: group.unconfiguredKey,
        jarPath,
      });
      console.log(`[e2e-2fa] Server UP at ${activeServer.baseUrl} (DB: ${activeServer.dbName}, unconfiguredKey=${group.unconfiguredKey})`);
      try {
        const code = await runNodeTestFile(
          group.file,
          {
            HUMITE_E2E_BASE_URL: activeServer.baseUrl,
          },
          (child) => {
            activeChild = child;
          },
        );
        if (code !== 0) {
          process.exitCode = code;
          return;
        }
      } finally {
        if (activeServer) {
          const srv = activeServer;
          activeServer = null;
          await srv.stop();
          console.log(`[e2e-2fa] Cleaned up ${runId} (DB ${srv.dbName} dropped).`);
        }
      }
    }
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

async function main() {
  const opts = parseCliArgs();
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.validate) {
    await runValidate();
    return;
  }
  await runLive(opts);
}

main().catch((err) => {
  console.error('[e2e-2fa] FATAL:', err?.stack || err);
  process.exit(1);
});
