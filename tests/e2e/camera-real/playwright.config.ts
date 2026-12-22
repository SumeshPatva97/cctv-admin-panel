import { defineConfig, devices } from '@playwright/test';
import { API_BASE, WEB_ORIGIN, WEB_PORT, probeStack } from './support/lab';

/**
 * Camera end-to-end tests on the REAL stack: this web app (Vite dev server, no mocks) →
 * cctv-api → MediaMTX gateway → fake RTSP camera, with video decoded by a real browser.
 *
 *   node tests/e2e/camera-real/run.mjs            # starts the lab, runs the suite, stops the lab
 *
 * or, with the lab already running (`cctv-api\scripts\streaming\start-stack.ps1`):
 *
 *   npx playwright test -c tests/e2e/camera-real/playwright.config.ts
 *
 * - **Skipped unless the stack is up**: the configuration probes the API (`/health/ready` with
 *   `streaming: "ok"`) and the gateway; when they are not there every test is skipped with the
 *   reason and no web server is started. Nothing here runs in `npm run test:e2e` or in CI — the
 *   files are named `*.camera.ts`, which only this configuration collects.
 * - **Microsoft Edge** (`channel: "msedge"`): the system browser decodes H.264, which
 *   Playwright's bundled Chromium is not guaranteed to.
 * - One worker, in file order: the tests share one gateway, one fake camera and one database
 *   (`cctv_crm_cam_e2e`), and several of them change the lab (stop a camera stream, disable a
 *   camera, restart the API with a short session lifetime).
 * - Ports: web 5174, API 4100 (the web-integration suite uses 5173 / 4200).
 */

// Probe once: the workers inherit the answer through the environment.
if (!process.env.CAMERA_REAL_STACK) {
  const stack = probeStack();
  process.env.CAMERA_REAL_STACK = stack.up ? 'up' : 'down';
  process.env.CAMERA_REAL_STACK_REASON = stack.reason;
}
const stackUp = process.env.CAMERA_REAL_STACK === 'up';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.camera.ts',
  // Not under the repository's `test-results/`: the mock suite empties that folder when it starts.
  outputDir: './test-results',
  globalSetup: './support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
    locale: 'en-GB',
  },
  projects: [
    {
      name: 'msedge',
      use: {
        ...devices['Desktop Edge'],
        channel: 'msedge',
        viewport: { width: 1440, height: 900 },
        launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
      },
    },
  ],
  webServer: stackUp
    ? {
        command: `npm run dev -- --port ${WEB_PORT} --strictPort`,
        url: WEB_ORIGIN,
        reuseExistingServer: true,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
        env: { VITE_API_BASE_URL: API_BASE, VITE_ENABLE_MOCKS: 'false' },
      }
    : undefined,
});
