import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The local streaming lab as the camera-real suite sees it. Every process belongs to the
 * PowerShell scripts of `cctv-api/scripts/streaming` (pid files, logs); this module only
 * calls them and reads the gateway's Control API to CHECK what the web app and the API did.
 *
 *   ffmpeg test patterns → fake RTSP camera :8554 → MediaMTX gateway :8889 / :9997 / :8189
 *                                                     ↕ auth hook + Control API
 *   this web app (Vite) :5174  ───────────────→  cctv-api :4100 (database cctv_crm_cam_e2e)
 *
 * The values mirror `cctv-api/scripts/streaming/_common.ps1` (throw-away development fixtures).
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(HERE, '..', '..', '..', '..');
export const API_DIR = path.resolve(WEB_ROOT, process.env.E2E_API_DIR ?? path.join('..', 'cctv-api'));
const SCRIPTS = path.join(API_DIR, 'scripts', 'streaming');

export const API_PORT = Number(process.env.STREAMING_E2E_API_PORT ?? 4100);
export const WEB_PORT = Number(process.env.CAMERA_E2E_WEB_PORT ?? 5174);
export const API_ORIGIN = `http://localhost:${API_PORT}`;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_BASE = `${API_ORIGIN}/api/v1`;
/**
 * `CAMERA_REAL_PROXY=1`: the app reaches the API through the dev server's own proxy
 * (`VITE_DEV_PROXY_TARGET` in `vite.config.ts`, one origin) instead of cross-origin. Video comes
 * straight from the gateway either way.
 */
export const PROXIED = Boolean(process.env.CAMERA_REAL_PROXY);
/** Where the BROWSER sends its API requests; the tests' own API client always uses `API_BASE`. */
export const BROWSER_API_ORIGIN = PROXIED ? WEB_ORIGIN : API_ORIGIN;
export const BROWSER_API_BASE = `${BROWSER_API_ORIGIN}/api/v1`;
export const GATEWAY_ORIGIN = `http://localhost:${process.env.MEDIAMTX_WEBRTC_PORT ?? 8889}`;
const CONTROL_URL = `http://127.0.0.1:${process.env.MEDIAMTX_CONTROL_PORT ?? 9997}`;

/** The fake camera's read account and streams (`cctv-api/docker/mediamtx/fake-camera.yml`). */
export const FAKE_CAMERA = {
  host: '127.0.0.1',
  port: 8554,
  username: 'camuser',
  password: 'campass-dev',
} as const;

export const SEED_PASSWORD = 'ChangeMe!12345';
export const SEED_USERS = {
  superadmin: 'superadmin@demo.local',
  admin: 'admin@demo.local',
  operator: 'operator@demo.local',
  employee: 'employee@demo.local',
} as const;
export type SeedRole = keyof typeof SEED_USERS;

/** Unique per run: every camera the suite registers is named `cam-e2e <RUN> …`. */
export const RUN_ID = Date.now().toString(36).slice(-5).toUpperCase();
export const CAMERA_PREFIX = 'cam-e2e';
export const cameraName = (label: string): string => `${CAMERA_PREFIX} ${RUN_ID} ${label}`;

// ───────────────────────── is the stack up? ─────────────────────────

export interface StackStatus {
  up: boolean;
  reason: string;
}

/**
 * Synchronous probe (the Playwright configuration needs the answer while it is being loaded):
 * the API must be ready with `streaming: "ok"` — which means the gateway answered the API
 * through its Control API — and the gateway's WHEP port must answer.
 */
export function probeStack(): StackStatus {
  const script = `
    const api = ${JSON.stringify(`${API_ORIGIN}/health/ready`)};
    const whep = ${JSON.stringify(`http://127.0.0.1:${new URL(GATEWAY_ORIGIN).port}/`)};
    const timeout = () => AbortSignal.timeout(3000);
    (async () => {
      let ready;
      try { ready = await (await fetch(api, { signal: timeout() })).json(); }
      catch { return 'cctv-api is not running on ${API_ORIGIN}'; }
      if (ready?.checks?.streaming !== 'ok') return 'cctv-api on ${API_ORIGIN} reports streaming=' + ready?.checks?.streaming;
      try { await fetch(whep, { signal: timeout() }); }
      catch { return 'the media gateway is not listening on ${GATEWAY_ORIGIN}'; }
      return 'up';
    })().then((answer) => process.stdout.write(answer));`;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 15_000 });
  const answer = (result.stdout ?? '').trim();
  if (answer === 'up') return { up: true, reason: '' };
  return {
    up: false,
    reason:
      `${answer || 'the stack probe failed'} — start the lab with ` +
      '`cctv-api\\scripts\\streaming\\start-stack.ps1` (or run `node tests/e2e/camera-real/run.mjs`)',
  };
}

/** Set by `playwright.config.ts`; the tests skip themselves unless it says the stack is up. */
export function stackStatus(): StackStatus {
  if (process.env.CAMERA_REAL_STACK === 'up') return { up: true, reason: '' };
  return {
    up: false,
    reason: process.env.CAMERA_REAL_STACK_REASON ?? 'the real camera stack is not running',
  };
}

// ───────────────────────── lab scripts ─────────────────────────

/** Environment for the scripts: this process's, minus what a test runner adds. */
function scriptEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(VITE_|NODE_OPTIONS$|DATABASE_URL$|TEST_DATABASE_URL$|PW_|PLAYWRIGHT_)/.test(key)) delete env[key];
  }
  return env;
}

/** Runs one of `cctv-api/scripts/streaming/*.ps1` to completion. */
export function runScript(script: string, args: readonly string[] = [], timeoutMs = 180_000): Promise<void> {
  const file = path.join(SCRIPTS, script);
  if (!existsSync(file)) return Promise.reject(new Error(`${file} not found (set E2E_API_DIR)`));
  return new Promise<void>((resolve, reject) => {
    // Output is discarded: the scripts start long-running processes, and a pipe inherited by
    // one of those would never close. Their own logs are in %LOCALAPPDATA%\cctv-crm-dev\streaming-run.
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args],
      { cwd: API_DIR, env: scriptEnv(), stdio: 'ignore', windowsHide: true },
    );
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${script} ${args.join(' ')} failed (exit ${code})`));
    });
  });
}

export type FakeStream = 'h264' | 'h265' | 'vp8' | 'h264-audio';

/** "Camera reachable, video gone": stops the ffmpeg publisher of one fake-camera stream. */
export const stopCameraStream = (stream: FakeStream): Promise<void> =>
  runScript('stop-fake-camera.ps1', ['-PublishersOnly', '-Streams', stream]);

export const startCameraStream = (stream: FakeStream): Promise<void> =>
  runScript('start-fake-camera.ps1', ['-Streams', stream]);

const FAKE_CAMERA_API = 'http://127.0.0.1:9996';
const FAKE_STREAMS: readonly FakeStream[] = ['h264', 'h265', 'vp8', 'h264-audio'];

/** The fake camera's streams that are being published right now. */
export async function publishedCameraStreams(): Promise<string[]> {
  const response = await fetch(`${FAKE_CAMERA_API}/v3/paths/list`, { signal: AbortSignal.timeout(5_000) });
  const body = (await response.json()) as { items?: { name: string; ready: boolean }[] };
  return (body.items ?? []).filter((item) => item.ready).map((item) => item.name);
}

/**
 * The lab does not supervise its ffmpeg publishers: one that died (a laptop that slept, a
 * broken pipe) stays dead. Start whatever is missing so a test never mistakes a dead test
 * pattern for a defect. Returns the streams it had to start.
 */
export async function ensureCameraStreams(): Promise<FakeStream[]> {
  const published = await publishedCameraStreams();
  const missing = FAKE_STREAMS.filter((stream) => !published.includes(stream));
  for (const stream of missing) await startCameraStream(stream);
  return missing;
}

const STACK_ARGS = ['-SkipDatabase', '-HealthIntervalSeconds', '10'];

/**
 * Restarts ONLY the API with another stream-session lifetime (`STREAM_SESSION_TTL_SECONDS`).
 * Sign-ins survive (sessions are in the database, keys in the API's `.env`); the gateway and
 * the fake camera keep running.
 */
export async function restartApi(sessionTtlSeconds: number): Promise<void> {
  await runScript('stop-api.ps1');
  await runScript('start-stack.ps1', [...STACK_ARGS, '-SessionTtlSeconds', String(sessionTtlSeconds)]);
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const response = await fetch(`${API_ORIGIN}/health/ready`, { signal: AbortSignal.timeout(3_000) });
      const body = (await response.json()) as { checks?: { streaming?: string } };
      if (response.status === 200 && body.checks?.streaming === 'ok') return;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) throw new Error('the API did not come back with streaming=ok');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

// ───────────────────────── gateway Control API (read-only) ─────────────────────────

/** Same derivation as the API (`src/integrations/streaming/runtime.ts`) from the dev hook secret. */
const controlPassword = (): string =>
  createHmac('sha256', 'dev-hook-secret').update('mediamtx-control-api/v1').digest('hex');

export interface GatewayViewer {
  id: string;
  path: string;
  /** `sid=<stream session id>` — the label the API makes every viewer carry. */
  query: string;
  state: string;
  expiresAt: string | null;
}

/** Every WebRTC viewer the gateway currently holds. */
export async function gatewayViewers(): Promise<GatewayViewer[]> {
  const response = await fetch(`${CONTROL_URL}/v3/webrtc/sessions/list?itemsPerPage=1000&page=0`, {
    headers: { Authorization: `Basic ${Buffer.from(`cctv-api:${controlPassword()}`).toString('base64')}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) throw new Error(`gateway Control API answered ${response.status}`);
  return ((await response.json()) as { items?: GatewayViewer[] }).items ?? [];
}

/** Stream-session ids of the gateway's current viewers. */
export async function viewerSessionIds(): Promise<string[]> {
  return (await gatewayViewers())
    .map((viewer) => new URLSearchParams(viewer.query).get('sid'))
    .filter((sid): sid is string => sid !== null);
}
