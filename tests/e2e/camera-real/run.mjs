#!/usr/bin/env node
/**
 * One command for the camera end-to-end suite on the real stack:
 *
 *   node tests/e2e/camera-real/run.mjs [--keep] [playwright arguments…]
 *
 * 1. starts the streaming lab of cctv-api (`scripts/streaming/start-stack.ps1`: migrates and
 *    seeds the lab database `cctv_crm_cam_e2e`, fake RTSP camera, MediaMTX gateway, the API on
 *    :4100 allowing the web origin http://localhost:5174),
 * 2. runs Playwright with `tests/e2e/camera-real/playwright.config.ts` (which starts this web
 *    app on :5174 against that API),
 * 3. stops everything the lab started (`stop-all.ps1`) — unless `--keep` is given.
 *
 * `CAMERA_REAL_PROXY=1` runs the app through the dev server's proxy (one origin) instead of
 * cross-origin.
 *
 * Windows only (the lab scripts are PowerShell). Needs the pinned tools of
 * `cctv-api/scripts/streaming/install-tools.ps1` and Microsoft Edge.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '..', '..', '..');
const apiDir = path.resolve(webRoot, process.env.E2E_API_DIR ?? path.join('..', 'cctv-api'));
const scripts = path.join(apiDir, 'scripts', 'streaming');

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const playwrightArgs = args.filter((arg) => arg !== '--keep');

if (!existsSync(path.join(scripts, 'start-stack.ps1'))) {
  console.error(`[camera-real] cctv-api not found at ${apiDir} (set E2E_API_DIR).`);
  process.exit(2);
}

function powershell(script, scriptArgs = []) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(VITE_|DATABASE_URL$|NODE_OPTIONS$)/.test(key)) delete env[key];
  return spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(scripts, script),
      ...scriptArgs,
    ],
    { cwd: apiDir, env, stdio: ['ignore', 'inherit', 'inherit'] },
  ).status;
}

let exitCode = 1;
try {
  const started = powershell('start-stack.ps1', [
    '-SessionTtlSeconds',
    '300',
    '-HealthIntervalSeconds',
    '10',
  ]);
  if (started !== 0) throw new Error(`start-stack.ps1 failed (exit ${started})`);
  const run = spawnSync(
    process.execPath,
    [
      path.join(webRoot, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      '-c',
      path.join(here, 'playwright.config.ts'),
      ...playwrightArgs,
    ],
    { cwd: webRoot, stdio: 'inherit' },
  );
  exitCode = run.status ?? 1;
} catch (error) {
  console.error(`[camera-real] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (!keep) powershell('stop-all.ps1', ['-Quiet']);
}
console.log(`\nCAMERA-REAL ${exitCode === 0 ? 'PASSED' : `FAILED (exit ${exitCode})`}`);
process.exit(exitCode);
