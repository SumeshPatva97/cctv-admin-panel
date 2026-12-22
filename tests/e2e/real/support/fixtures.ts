import { test as base, expect, type BrowserContext, type ConsoleMessage, type Page } from '@playwright/test';
import { ApiSession } from './api';
import { API_BASE, SEED_PASSWORD, SEED_USERS, WEB_ORIGIN, type SeedRole } from './env';

/**
 * Sign a browser context in through the API (same cookies as the login form would set), then
 * open `path`. The UI sign-in itself is covered by the auth spec; everything else uses this to
 * stay fast and to keep the number of form logins low.
 */
export async function signIn(
  page: Page,
  who: SeedRole | { email: string; password: string },
  path = '/',
): Promise<void> {
  const credentials = typeof who === 'string' ? { email: SEED_USERS[who], password: SEED_PASSWORD } : who;
  const csrf = await page.request.get(`${API_BASE}/auth/csrf`);
  const token = ((await csrf.json()) as { data: { csrfToken: string } }).data.csrfToken;
  const response = await page.request.post(`${API_BASE}/auth/login`, {
    headers: { Origin: WEB_ORIGIN, 'X-CSRF-Token': token },
    data: { email: credentials.email, password: credentials.password },
  });
  expect(response.status(), `API login of ${credentials.email}`).toBe(200);
  await page.goto(path);
}

/** Sign in through the login form, as a person would. */
export async function signInWithForm(page: Page, email: string, password: string = SEED_PASSWORD): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

/**
 * Console errors and uncaught exceptions of a page. Failed-resource lines are ignored: every
 * refused API call (401 before sign-in, an expected 403/409…) produces one, and the tests assert
 * on those responses directly.
 */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message: ConsoleMessage) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(`Uncaught: ${error.message}`));
  return errors;
}

/** A toast notification with this text is shown (the visible one, not its screen-reader copy). */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(
    page.getByRole('region', { name: /^Notifications/ }).getByRole('listitem').filter({ hasText: text }).first(),
  ).toBeVisible();
}

/** Links of one section of the main navigation, in order. */
export async function navLinks(page: Page, section: 'Administration' | 'My workspace'): Promise<string[]> {
  const list = page.getByRole('navigation', { name: 'Main' }).getByRole('list', { name: section });
  if ((await list.count()) === 0) return [];
  return (await list.getByRole('link').allTextContents()).map((text) => text.trim());
}

interface Fixtures {
  /** Super-admin API session for arranging data. */
  admin: ApiSession;
  /** Opens a second, independent browser (own cookies) — another person on another device. */
  secondBrowser: () => Promise<{ context: BrowserContext; page: Page }>;
}

export const test = base.extend<Fixtures>({
  // Playwright requires the first argument of a fixture to be an object destructuring pattern.
  // eslint-disable-next-line no-empty-pattern
  admin: async ({}, use) => {
    const session = await ApiSession.as('superadmin');
    await use(session);
    await session.dispose();
  },
  secondBrowser: async ({ browser, timezoneId, locale }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN, timezoneId, locale });
      contexts.push(context);
      return { context, page: await context.newPage() };
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };
