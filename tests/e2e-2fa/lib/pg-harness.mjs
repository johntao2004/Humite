import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SAFE_DB_NAME = /^humite_e2e_[a-z0-9_]+$/;
const SAFE_ROLE_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function buildPsqlArgs(pgConfig, dbName) {
  const args = ['-h', pgConfig.pgHost, '-p', String(pgConfig.pgPort), '-d', dbName, '-v', 'ON_ERROR_STOP=1'];
  if (pgConfig.pgAdminUser) {
    args.push('-U', pgConfig.pgAdminUser);
  }
  return args;
}

export async function checkPostgresAvailable(pgConfig) {
  const args = [...buildPsqlArgs(pgConfig, pgConfig.pgAdminDb), '-Atc', 'SELECT 1;'];
  const { stdout } = await execFileAsync('psql', args, { timeout: 10_000 });
  if (stdout.trim() !== '1') {
    throw new Error(`Unexpected psql probe response: ${stdout}`);
  }
}

export async function createEphemeralDatabase(pgConfig, runId) {
  const dbName = `humite_e2e_${runId.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
  if (!SAFE_DB_NAME.test(dbName)) {
    throw new Error(`Unsafe ephemeral database name: ${dbName}`);
  }
  const ownerRole = pgConfig.pgAppUser;
  if (!SAFE_ROLE_NAME.test(ownerRole)) {
    throw new Error(`Unsafe database owner role: ${ownerRole}`);
  }

  const sql = `CREATE DATABASE "${dbName}" OWNER "${ownerRole}";`;
  const args = [...buildPsqlArgs(pgConfig, pgConfig.pgAdminDb), '-c', sql];
  await execFileAsync('psql', args, { timeout: 15_000 });

  return {
    dbName,
    jdbcUrl: `jdbc:postgresql://${pgConfig.pgHost}:${pgConfig.pgPort}/${dbName}`,
    drop: () => dropEphemeralDatabase(pgConfig, dbName),
  };
}

export async function dropEphemeralDatabase(pgConfig, dbName) {
  if (!SAFE_DB_NAME.test(dbName)) {
    throw new Error(`Refusing to drop non-ephemeral database: ${dbName}`);
  }
  const sql = `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE);`;
  const args = [...buildPsqlArgs(pgConfig, pgConfig.pgAdminDb), '-c', sql];
  await execFileAsync('psql', args, { timeout: 20_000 });
}
