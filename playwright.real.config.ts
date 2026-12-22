import { defineConfig, devices } from '@playwright/test';
import { API_ORIGIN, API_PORT, WEB_ORIGIN, WEB_PORT } from './tests/e2e/real/support/env';

/**
 * End-to-end tests on the REAL stack: this web app (Vite dev server, no mocks) talking to a
 * real cctv-api and PostgreSQL.
 *
 *   npm run test:e2e:real
 *
 * Playwright starts both servers itself: `tests/e2e/real/stack/start-api.mjs` wipes, migrates
 * and seeds the e2e database (`cctv_crm_int` — it refuses anything not ending in `_int` or
 * `_e2e`) and runs the API on port 4200; the web app runs on port 5173 against it. Set
 * `E2E_REUSE_STACK=1` to use servers you started yourself (no reset then).
 *
 * By default the browser calls the API cross-origin (http://localhost:5173 → :4200), as in
 * development. `E2E_WEB_PROXY=1` runs the same suite through the dev server's proxy instead
 * (relative `VITE_API_BASE_URL=/api/v1`, same-origin cookies and WebSocket).
 *
 * The tests share one database and change it, so they run serially in one worker. Each test
 * creates the records it needs (unique names per run) and only relies on the six seed logins.
 */
const reuse = Boolean(process.env.E2E_REUSE_STACK);
const proxied = Boolean(process.env.E2E_WEB_PROXY);

export default defineConfig({
  testDir: './tests/e2e/real',
  outputDir: './test-results/real',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report/real' }]]
    : [['list']],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The app renders every time in the organization timezone; a browser on the other side of
    // the world proves it does not fall back to the device's.
    timezoneId: process.env.E2E_BROWSER_TZ ?? 'America/Los_Angeles',
    locale: 'en-GB',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: 'node tests/e2e/real/stack/start-api.mjs',
      url: `${API_ORIGIN}/health/ready`,
      reuseExistingServer: reuse,
      timeout: 300_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_ORIGIN: WEB_ORIGIN },
    },
    {
      // --bypass-lock: another dev server of this checkout may be running on another port.
      command: `npm run dev -- --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: WEB_ORIGIN,
      reuseExistingServer: reuse,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        VITE_API_BASE_URL: proxied ? '/api/v1' : `${API_ORIGIN}/api/v1`,
        VITE_DEV_PROXY_TARGET: proxied ? API_ORIGIN : '',
        VITE_ENABLE_MOCKS: 'false',
        VITE_CACHE_DIR: 'node_modules/.vite-e2e-real',
      },
    },
  ],
});
