import { ApiSession } from './support/api';
import { me } from './support/data';
import { API_BASE, type SeedRole } from './support/env';
import { expect, navLinks, signIn, test, trackErrors } from './support/fixtures';

/**
 * The permission matrix of the product, written down independently of the app's own navigation
 * table: which menu entry needs which permission (any of), and the heading its page shows.
 */
const ADMIN_PAGES = [
  { label: 'Dashboard', path: '/dashboard', heading: 'Dashboard', anyOf: ['dashboard:view'] },
  { label: 'Employees', path: '/employees', heading: 'Employees', anyOf: ['employees:read'] },
  { label: 'Departments', path: '/departments', heading: 'Departments', anyOf: ['departments:read'] },
  { label: 'Attendance', path: '/attendance', heading: 'Attendance', anyOf: ['attendance:read', 'corrections:review'] },
  { label: 'Working Hours', path: '/working-hours', heading: 'Working Hours', anyOf: ['reports:view'] },
  { label: 'Shifts', path: '/shifts', heading: 'Shifts', anyOf: ['shifts:read'] },
  { label: 'Cameras', path: '/cameras', heading: 'Cameras', anyOf: ['cameras:read'] },
  { label: 'Live Monitoring', path: '/live-monitoring', heading: 'Live Monitoring', anyOf: ['cameras:view_live'] },
  { label: 'Reports', path: '/reports', heading: 'Reports', anyOf: ['reports:view'] },
  { label: 'Users & Roles', path: '/users-roles', heading: 'Users & Roles', anyOf: ['users:read', 'roles:read'] },
  { label: 'Audit Logs', path: '/audit-logs', heading: 'Audit Logs', anyOf: ['audit:read'] },
  { label: 'Settings', path: '/settings', heading: 'Settings', anyOf: ['settings:read', 'sites:read'] },
] as const;

const SELF_SERVICE_PAGES = [
  { label: 'Overview', path: '/me/overview', heading: 'Overview' },
  { label: 'My Attendance', path: '/me/attendance', heading: 'My Attendance' },
  { label: 'Working Hours', path: '/me/working-hours', heading: 'Working Hours' },
  { label: 'Correction Requests', path: '/me/corrections', heading: 'Correction Requests' },
  { label: 'My Profile', path: '/me/profile', heading: 'My Profile' },
] as const;

/** What each seed login is expected to see (the seed's roles; see cctv-api `prisma/seed.ts`). */
const ROLES: Record<SeedRole, { landing: string; admin: string[]; selfService: boolean }> = {
  superadmin: { landing: '/dashboard', admin: ADMIN_PAGES.map((page) => page.label), selfService: false },
  admin: { landing: '/dashboard', admin: ADMIN_PAGES.map((page) => page.label), selfService: false },
  manager: {
    landing: '/dashboard',
    admin: ['Dashboard', 'Employees', 'Departments', 'Attendance', 'Working Hours', 'Shifts', 'Reports'],
    selfService: true,
  },
  operator: { landing: '/dashboard', admin: ['Dashboard', 'Cameras', 'Live Monitoring'], selfService: true },
  employee: { landing: '/me/overview', admin: [], selfService: true },
  auditor: {
    landing: '/dashboard',
    admin: [
      'Dashboard',
      'Employees',
      'Departments',
      'Attendance',
      'Working Hours',
      'Shifts',
      'Cameras',
      'Reports',
      'Users & Roles',
      'Audit Logs',
      'Settings',
    ],
    selfService: false,
  },
};

for (const role of Object.keys(ROLES) as SeedRole[]) {
  const expected = ROLES[role];

  test(`${role}: lands on ${expected.landing}, sees exactly the permitted menu and every page of it works`, async ({
    page,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const failedCalls: string[] = [];
    page.on('response', (response) => {
      if (!response.url().startsWith(API_BASE) || response.status() < 400) return;
      // This stack runs without a media gateway (STREAMING_ENABLED=false): the live wall asks for
      // stream sessions and is told 503 STREAMING_UNAVAILABLE, which it shows per tile. Live video
      // has its own suite (tests/e2e/camera-real).
      if (response.status() === 503 && response.url().endsWith('/stream-session')) return;
      failedCalls.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });

    await signIn(page, role, '/');
    await expect(page).toHaveURL(new RegExp(`${expected.landing}$`));

    // The menu is derived from the permissions the API reports for this login…
    const session = await ApiSession.as(role);
    const profile = await me(session);
    await session.dispose();
    const permitted = ADMIN_PAGES.filter((entry) => entry.anyOf.some((key) => profile.permissions.includes(key)));
    expect(await navLinks(page, 'Administration')).toEqual(permitted.map((entry) => entry.label));
    // …and matches what the role is documented to see.
    expect(permitted.map((entry) => entry.label)).toEqual(expected.admin);
    expect(Boolean(profile.employee)).toBe(expected.selfService);
    expect(await navLinks(page, 'My workspace')).toEqual(
      expected.selfService ? SELF_SERVICE_PAGES.map((entry) => entry.label) : [],
    );

    const visit = async (section: string, entry: { label: string; path: string; heading: string }) => {
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('list', { name: section })
        .getByRole('link', { name: entry.label, exact: true })
        .click();
      await expect(page, entry.label).toHaveURL(new RegExp(`^[^?]*${entry.path}(/[a-z-]+)?(\\?.*)?$`));
      await expect(page.getByRole('heading', { level: 1, name: entry.heading, exact: true }), entry.label).toBeVisible();
      await expect(page.getByRole('main').getByRole('progressbar'), entry.label).toHaveCount(0);
      await expect(page.getByText('Error 403'), entry.label).toHaveCount(0);
    };
    for (const entry of permitted) await visit('Administration', entry);
    if (expected.selfService) for (const entry of SELF_SERVICE_PAGES) await visit('My workspace', entry);

    // A page outside the role: the URL stays, the 403 page shows, and nothing was fetched for it.
    const forbidden = ADMIN_PAGES.filter((entry) => !permitted.includes(entry));
    for (const entry of forbidden) {
      await page.goto(entry.path);
      await expect(page.getByText('Error 403'), entry.path).toBeVisible();
      await expect(page, entry.path).toHaveURL(new RegExp(`${entry.path}$`));
    }
    if (!expected.selfService) {
      await page.goto('/me/overview');
      await expect(page.getByText('Error 403')).toBeVisible();
    }

    expect(failedCalls, 'no API call of a permitted page may be refused').toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('an unknown address shows the not-found page inside the app', async ({ page }) => {
  await signIn(page, 'employee', '/no-such-page');
  await expect(page.getByText('Error 404')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test('times are shown in the organization timezone, not the browser one', async ({ page, admin }) => {
  // The browser runs in America/Los_Angeles (playwright.real.config.ts); the organization is in
  // Asia/Kolkata. A check-in at 09:00 IST must read 09:00, not 19:30 of the previous day.
  const profile = await me(admin);
  expect(profile.organization.timezone).toBe('Asia/Kolkata');
  expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('America/Los_Angeles');

  const days = await admin.list<{ id: string; firstCheckInAt: string; localWorkDate: string }>('/attendance', {
    pageSize: 1,
    status: 'COMPLETED',
  });
  const day = days.data[0];
  expect(day, 'the seed has completed attendance days').toBeTruthy();
  const istTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(day!.firstCheckInAt));

  await signIn(page, 'admin', `/attendance/days/${day!.id}`);
  await expect(page.getByText('Times shown in')).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('Asia/Kolkata');
  const sessions = page.getByRole('table', { name: 'Work sessions and breaks' });
  await expect(sessions.getByRole('row').nth(1).getByRole('cell').first()).toHaveText(istTime);
});
