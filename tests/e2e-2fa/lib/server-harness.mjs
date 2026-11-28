import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { DEFAULT_JAR_PATH, REPO_ROOT, allocateFreePort, randomHexKey } from './config.mjs';
import { createEphemeralDatabase } from './pg-harness.mjs';

const execFileAsync = promisify(execFile);

export async function ensureServerJar({ forceBuild = false } = {}) {
  let exists = false;
  try {
    await fs.access(DEFAULT_JAR_PATH);
    exists = true;
  } catch {
    exists = false;
  }

  if (forceBuild || !exists) {
    const mvnw = path.join(REPO_ROOT, 'apps/server/mvnw');
    const pom = path.join(REPO_ROOT, 'apps/server/pom.xml');
    await execFileAsync(mvnw, ['-f', pom, '-DskipTests', 'package'], {
      cwd: REPO_ROOT,
      timeout: 300_000,
      maxBuffer: 10 * 1024 * 1024,
    });
  }

  await fs.access(DEFAULT_JAR_PATH);
  return DEFAULT_JAR_PATH;
}

async function waitForHealth(baseUrl, child, getLogs, timeoutMs = 90_000) {
  const start = Date.now();
  let lastErr = '';
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`Server process exited early with code ${child.exitCode}.\nLogs:\n${getLogs()}`);
    }
    try {
      const res = await fetch(`${baseUrl}/actuator/health`);
      if (res.ok) {
        const body = await res.json();
        if (body?.status === 'UP') {
          return;
        }
        lastErr = `health status=${body?.status}`;
      } else {
        lastErr = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastErr = err?.message || String(err);
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for server health at ${baseUrl} (${lastErr}).\nLogs:\n${getLogs()}`);
}

export async function startIsolatedServer({
  runId,
  pgConfig,
  unconfiguredKey = false,
  jarPath = DEFAULT_JAR_PATH,
} = {}) {
  const port = await allocateFreePort('127.0.0.1');
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = await createEphemeralDatabase(pgConfig, runId);

  const storageBase = path.join(REPO_ROOT, '.local', 'e2e-2fa', runId);
  const libraryDir = path.join(storageBase, 'library');
  const fontsDir = path.join(storageBase, 'fonts');
  const contentDir = path.join(storageBase, 'content');
  await Promise.all([
    fs.mkdir(libraryDir, { recursive: true }),
    fs.mkdir(fontsDir, { recursive: true }),
    fs.mkdir(contentDir, { recursive: true }),
  ]);

  const env = {
    ...process.env,
    SERVER_ADDRESS: '127.0.0.1',
    SERVER_PORT: String(port),
    HUMITE_API_PORT: String(port),
    HUMITE_DATABASE_URL: db.jdbcUrl,
    HUMITE_DATABASE_USER: pgConfig.pgAppUser,
    HUMITE_DATABASE_PASSWORD: pgConfig.pgAppPassword,
    HUMITE_STORAGE_ROOTS_0_NAME: 'E2ELibrary',
    HUMITE_STORAGE_ROOTS_0_PATH: libraryDir,
    HUMITE_FONT_STORAGE_PATH: fontsDir,
    HUMITE_CONTENT_STORAGE_PATH: contentDir,
    HUMITE_PUBLIC_BASE_URL: baseUrl,
    HUMITE_COOKIE_SECURE: 'false',
    HUMITE_AI_SETTINGS_ENCRYPTION_KEY: randomHexKey(32),
    HUMITE_TWO_FACTOR_ENCRYPTION_KEY: unconfiguredKey ? '' : randomHexKey(32),
  };

  const logChunks = [];
  const pushLog = (chunk) => {
    logChunks.push(chunk.toString('utf8'));
    if (logChunks.length > 120) {
      logChunks.shift();
    }
  };
  const getLogs = () => logChunks.join('');

  const child = spawn(
    'java',
    [
      '-jar',
      jarPath,
      '--spring.profiles.active=api',
      `--server.address=127.0.0.1`,
      `--server.port=${port}`,
    ],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  child.stdout.on('data', pushLog);
  child.stderr.on('data', pushLog);

  const stop = async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      const exited = await Promise.race([
        new Promise((resolve) => child.once('exit', () => resolve(true))),
        new Promise((resolve) => setTimeout(() => resolve(false), 6000)),
      ]);
      if (!exited && child.exitCode === null) {
        child.kill('SIGKILL');
        await new Promise((resolve) => child.once('exit', () => resolve()));
      }
    }
    await fs.rm(storageBase, { recursive: true, force: true }).catch(() => {});
    await db.drop().catch(() => {});
  };

  try {
    await waitForHealth(baseUrl, child, getLogs);
  } catch (err) {
    await stop();
    throw err;
  }

  return {
    baseUrl,
    port,
    dbName: db.dbName,
    unconfiguredKey,
    stop,
    getLogs,
  };
}
