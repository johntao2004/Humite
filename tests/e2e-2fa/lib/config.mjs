import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SUITE_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(SUITE_ROOT, '../..');
export const DEFAULT_JAR_PATH = path.join(REPO_ROOT, 'apps/server/target/humite-1.0.0.jar');

export function createRunId(prefix = '') {
  const stamp = Date.now().toString(36);
  const rand = crypto.randomBytes(3).toString('hex');
  return prefix ? `${prefix}_${stamp}_${rand}` : `${stamp}_${rand}`;
}

export function randomHexKey(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export async function allocateFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate ephemeral TCP port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

export function getTargetConfig() {
  const baseUrl = (process.env.HUMITE_E2E_BASE_URL || '').replace(/\/+$/, '');
  const webUrl = (process.env.HUMITE_E2E_WEB_URL || '').replace(/\/+$/, '');
  return {
    baseUrl,
    webUrl,
    ownerUsername: process.env.HUMITE_E2E_OWNER_USERNAME || 'e2e_owner',
    ownerDisplayName: process.env.HUMITE_E2E_OWNER_DISPLAY_NAME || 'E2E Site Owner',
    ownerPassword: process.env.HUMITE_E2E_OWNER_PASSWORD || 'HumiteOwner!2026',
    allowExistingOwner: process.env.HUMITE_E2E_ALLOW_EXISTING_OWNER === '1',
    pgHost: process.env.HUMITE_PG_HOST || 'localhost',
    pgPort: Number(process.env.HUMITE_PG_PORT || '5432'),
    pgAdminDb: process.env.HUMITE_PG_ADMIN_DB || 'postgres',
    pgAdminUser: process.env.HUMITE_PG_ADMIN_USER || '',
    pgAppUser: process.env.HUMITE_DATABASE_USER || 'humite',
    pgAppPassword: process.env.HUMITE_DATABASE_PASSWORD || 'humite-local-dev',
  };
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    validate: false,
    build: false,
    skipUnconfigured: false,
    tiers: null,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--validate' || arg === '--dry-run') {
      opts.validate = true;
    } else if (arg === '--build') {
      opts.build = true;
    } else if (arg === '--skip-unconfigured') {
      opts.skipUnconfigured = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg.startsWith('--tier=')) {
      const raw = arg.slice('--tier='.length).trim();
      const parts = raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      opts.tiers = parts;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}
