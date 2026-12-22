import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke tests against the mock API. The suite for the real API lives in
 * `tests/e2e/real` and has its own configuration (`playwright.real.config.ts`).
 *
 * By default the suite starts the Vite dev server with the mock API (`npm run dev:mock`) and
 * runs against it. To run against a real stack instead, start it yourself and set
 * `E2E_BASE_URL` (no web server is started then):
 *
 *   E2E_BASE_URL=https://staging.example.test npm run test:e2e
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
const useLocalServer = !process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: '**/real/**',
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
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@responsive/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@responsive/ },
  ],
  webServer: useLocalServer
    ? {
        command: 'npm run dev:mock',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
      }
    : undefined,
});
