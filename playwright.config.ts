import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke tests against the mock API. The suites for the real API live in
 * `tests/e2e/real` (`playwright.real.config.ts`) and `tests/e2e/camera-real`, each with a
 * configuration of its own.
 *
 * By default the suite starts the Vite dev server with the mock API (`npm run dev:mock`) and
 * runs against it. To run against a real stack instead, start it yourself and set
 * `E2E_BASE_URL` (no web server is started then):
 *
 *   E2E_BASE_URL=https://staging.example.test npm run test:e2e
 *
 * The mock API runs inside the browser and builds its demo data from the browser's clock, so
 * the suite must pass at any time of day in any timezone. To prove that for a change, run it
 * with another browser timezone and/or a pinned clock (see `tests/e2e/smoke.spec.ts`):
 *
 *   E2E_TZ=UTC E2E_NOW=2026-12-31T23:59:30Z npm run test:e2e
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
const useLocalServer = !process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: ['**/real/**', '**/camera-real/**'],
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Default: the machine's timezone (UTC on the CI runners).
    ...(process.env.E2E_TZ ? { timezoneId: process.env.E2E_TZ } : {}),
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@responsive/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@responsive/ },
  ],
  webServer: useLocalServer
    ? {
        // --bypass-lock: another dev server of this checkout may be running on another port.
        command: 'npm run dev:mock -- --bypass-lock',
        env: { VITE_CACHE_DIR: 'node_modules/.vite-e2e-mock' },
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
      }
    : undefined,
});
