import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

/**
 * Smoke test. Runs against the mock-enabled dev server by default (see playwright.config.ts);
 * the seed logins are the development logins from the API contract.
 */
const PASSWORD = 'ChangeMe!12345';

/**
 * Collects console errors and uncaught exceptions. A signed-out visit legitimately produces
 * 401s on `/auth/me` and `/auth/refresh`, which the browser logs as failed resources — those
 * (and only those) are ignored.
 */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  const isExpectedAuthProbe = (message: ConsoleMessage) =>
    message.text().startsWith('Failed to load resource') &&
    /\/auth\/(me|refresh)$/.test(message.location().url);
  page.on('console', (message) => {
    if (message.type() === 'error' && !isExpectedAuthProbe(message)) errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`Uncaught: ${error.message}`));
  return errors;
}

// `E2E_NOW=<ISO instant>` starts the browser clock there (it keeps ticking) — used to prove the
// suite does not depend on the time of day or the date it happens to run at.
test.beforeEach(async ({ page }) => {
  const now = process.env.E2E_NOW;
  if (!now) return;
  if (Number.isNaN(Date.parse(now))) throw new Error(`E2E_NOW is not an ISO 8601 timestamp: ${now}`);
  await page.clock.install({ time: new Date(now) });
});

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('admin signs in, sees the dashboard and opens employees', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, 'admin@demo.local');

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await expect(page).toHaveTitle(/Dashboard/);
  const figures = page.getByRole('region', { name: 'Key figures' });
  for (const label of ['Present today', 'Absent today', 'Late arrivals', 'On break', 'Online cameras']) {
    await expect(figures.getByText(label)).toBeVisible();
  }
  await expect(page.getByRole('region', { name: 'Attendance trend' }).getByRole('img')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recent activity' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Employees' }).click();
  await expect(page).toHaveURL(/\/employees$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Employees' });
  await expect(table.getByRole('link', { name: 'Arjun Mehta' })).toBeVisible();
  await expect(page.getByText('Showing 1–20 of 26')).toBeVisible();

  // Filters are URL-synced and survive a reload (the mock session does too).
  await page.getByRole('searchbox', { name: 'Search' }).fill('elena');
  await expect(page).toHaveURL(/\?q=elena$/);
  await expect(table.getByRole('rowheader')).toHaveCount(1);
  await page.reload();
  await expect(table.getByRole('link', { name: 'Elena Dsouza' })).toBeVisible();

  await table.getByRole('link', { name: 'Elena Dsouza' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Elena Dsouza' })).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Shift assignment history' }).getByText('Current'),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test('every Phase A page renders for a super admin without console errors', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, 'superadmin@demo.local');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();

  const pages: { path: string; heading: string; landmark: () => ReturnType<Page['getByRole']> }[] = [
    {
      path: '/employees',
      heading: 'Employees',
      landmark: () => page.getByRole('link', { name: 'Maya Fernandes' }),
    },
    {
      path: '/departments',
      heading: 'Departments',
      landmark: () => page.getByRole('rowheader', { name: /Operations/ }),
    },
    {
      path: '/users-roles/users',
      heading: 'Users & Roles',
      landmark: () => page.getByRole('rowheader', { name: /Priya Nair/ }),
    },
    {
      path: '/users-roles/roles',
      heading: 'Users & Roles',
      landmark: () => page.getByRole('link', { name: 'Site Supervisor' }),
    },
    {
      path: '/settings/organization',
      heading: 'Settings',
      landmark: () => page.getByRole('form', { name: 'Organization settings' }),
    },
    {
      path: '/settings/sites',
      heading: 'Settings',
      landmark: () => page.getByRole('rowheader', { name: 'Head Office' }),
    },
    {
      path: '/audit-logs',
      heading: 'Audit Logs',
      landmark: () => page.getByRole('table', { name: 'Audit log entries' }),
    },
    {
      path: '/account/security',
      heading: 'Account security',
      landmark: () => page.getByRole('form', { name: 'Password' }),
    },
    { path: '/shifts', heading: 'Shifts', landmark: () => page.getByRole('table', { name: 'Shifts' }) },
    {
      path: '/dev/components',
      heading: 'Components',
      landmark: () => page.getByRole('button', { name: 'Primary' }),
    },
  ];

  for (const entry of pages) {
    await page.goto(entry.path);
    await expect(page.getByRole('heading', { level: 1, name: entry.heading }), entry.path).toBeVisible();
    await expect(entry.landmark(), entry.path).toBeVisible();
  }

  // Role editor: system roles are read-only.
  await page.goto('/users-roles/roles');
  await page.getByRole('link', { name: 'Manager', exact: true }).click();
  await expect(page.getByText('System role — read only.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Employees: View' })).toBeDisabled();

  // Sign out returns to the login page.
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('an employee lands on Overview and is refused admin pages', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, 'employee@demo.local');

  await expect(page).toHaveURL(/\/me\/overview$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveCount(5);

  await page.goto('/employees');
  await expect(page.getByText('Error 403')).toBeVisible();
  await expect(page).toHaveURL(/\/employees$/);

  expect(errors).toEqual([]);
});

test('navigation collapses into a drawer on a phone @responsive', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page, 'admin@demo.local');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();

  // The sidebar is hidden; the menu button opens it as a dialog.
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog', { name: /Navigation/ });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('link', { name: 'Employees' }).click();

  await expect(drawer).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Employees' }).getByRole('link', { name: 'Arjun Mehta' }),
  ).toBeVisible();

  // The page itself must not scroll sideways on a narrow screen.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  expect(errors).toEqual([]);
});
