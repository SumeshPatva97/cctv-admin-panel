#!/usr/bin/env node
/**
 * Starts cctv-api for the real-stack end-to-end suite:
 *
 *   1. drops and recreates the `public` schema of the e2e database,
 *   2. applies the API's migrations and runs its development seed,
 *   3. runs the API on E2E_API_PORT with an environment of its own.
 *
 * The database is THROWN AWAY on every start, so this script refuses any database whose name
 * does not end in `_int` or `_e2e` (default: `cctv_crm_int` on the local dev cluster). It never
 * reads or writes the API's `.env`: every variable the API needs is passed explicitly, with
 * secrets generated for this run.
 *
 * Playwright starts it through `webServer` in `playwright.real.config.ts`. To run the stack by
 * hand (for debugging, with `E2E_REUSE_STACK=1 npm run test:e2e:real` in another terminal):
 *
 *   node tests/e2e/real/stack/start-api.mjs
 *   npm run dev:e2e
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const apiDir = path.resolve(webRoot, process.env.E2E_API_DIR ?? path.join('..', 'cctv-api'));
const databaseUrl = process.env.E2E_DATABASE_URL ?? 'postgresql://app:app@localhost:5433/cctv_crm_int';
const apiPort = process.env.E2E_API_PORT ?? '4200';
const webOrigin = process.env.E2E_WEB_ORIGIN ?? 'http://localhost:5173';

function fail(message) {
  console.error(`[e2e:api] ${message}`);
  process.exit(1);
}

let databaseName;
try {
  databaseName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
} catch {
  fail('E2E_DATABASE_URL is not a valid connection string.');
}
if (!/^[A-Za-z0-9_]+_(int|e2e)$/.test(databaseName)) {
  fail(
    `Refusing to reset database "${databaseName}": the e2e database is wiped on every run, ` +
      'so its name must end in "_int" or "_e2e" (default: cctv_crm_int).',
  );
}
if (!existsSync(path.join(apiDir, 'prisma', 'schema.prisma'))) {
  fail(`cctv-api not found at ${apiDir} (set E2E_API_DIR).`);
}
if (!existsSync(path.join(apiDir, 'node_modules', 'prisma'))) {
  fail(`cctv-api has no node_modules — run \`npm ci\` in ${apiDir} first.`);
}

const secret = (bytes = 48) => randomBytes(bytes).toString('base64url');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: apiPort,
  APP_ORIGIN: webOrigin,
  DATABASE_URL: databaseUrl,
  REDIS_URL: '',
  AUTH_ACCESS_SECRET: secret(),
  AUTH_REFRESH_SECRET: secret(),
  ENCRYPTION_KEY_V1: randomBytes(32).toString('base64'),
  ENCRYPTION_ACTIVE_KEY_VERSION: '1',
  COOKIE_DOMAIN: '',
  COOKIE_SECURE: 'false',
  TRUST_PROXY: 'false',
  LOG_LEVEL: process.env.E2E_API_LOG_LEVEL ?? 'warn',
  // Attendance, reports and identity never depend on the media gateway.
  STREAMING_ENABLED: 'false',
  // The suite signs in far more often than a person would (default: 20 per 15 minutes per IP).
  RATE_LIMIT_LOGIN_MAX: '100000',
};
// Only this run's key may exist: a developer's ENCRYPTION_KEY_V2… must not leak in.
for (const name of Object.keys(env)) {
  if (/^ENCRYPTION_KEY_V\d+$/.test(name) && name !== 'ENCRYPTION_KEY_V1') delete env[name];
}

const bin = (...parts) => path.join(apiDir, 'node_modules', ...parts);

function step(label, args, options = {}) {
  console.info(`[e2e:api] ${label}`);
  const result = spawnSync(process.execPath, args, {
    cwd: apiDir,
    env,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
  if (result.status !== 0) {
    fail(`${label} failed:\n${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  }
}

const prisma = bin('prisma', 'build', 'index.js');
step(`resetting database "${databaseName}"`, [prisma, 'db', 'execute', '--url', databaseUrl, '--stdin'], {
  input: 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;',
});
step('applying migrations', [prisma, 'migrate', 'deploy']);
step('seeding', [bin('tsx', 'dist', 'cli.mjs'), path.join('prisma', 'seed.ts')]);

console.info(`[e2e:api] starting cctv-api on port ${apiPort} (origin ${webOrigin})`);
const server = spawn(process.execPath, [bin('tsx', 'dist', 'cli.mjs'), path.join('src', 'server.ts')], {
  cwd: apiDir,
  env,
  stdio: 'inherit',
});
const stop = () => {
  if (!server.killed) server.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);
server.on('exit', (code) => process.exit(code ?? 0));
