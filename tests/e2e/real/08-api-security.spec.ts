import type { Page } from '@playwright/test';
import { addDays, createEmployee, localDate, me, systemRole } from './support/data';
import { API_BASE, type SeedRole } from './support/env';
import { expect, signIn, test } from './support/fixtures';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
interface Call {
  method: Method;
  path: string;
  body?: unknown;
}
interface Answer {
  status: number;
  code: string | null;
}

/**
 * A request made by the page itself — the browser decides which cookies go along, exactly as
 * for the app's own calls. `csrf: 'valid'` fetches a token first, like the app does.
 */
async function browserCall(
  page: Page,
  call: Call,
  csrf: 'valid' | 'none' | 'bogus' = 'valid',
): Promise<Answer> {
  return page.evaluate(
    async ({ base, call, csrf }) => {
      const headers: Record<string, string> = {};
      if (call.method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        if (csrf === 'valid') {
          const response = await fetch(`${base}/auth/csrf`, { credentials: 'include' });
          headers['X-CSRF-Token'] = (
            (await response.json()) as { data: { csrfToken: string } }
          ).data.csrfToken;
        } else if (csrf === 'bogus') {
          headers['X-CSRF-Token'] = 'not-a-token';
        }
      }
      const response = await fetch(`${base}${call.path}`, {
        method: call.method,
        credentials: 'include',
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
      });
      const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      return { status: response.status, code: body?.error?.code ?? null };
    },
    { base: API_BASE, call, csrf },
  );
}

const describe = (call: Call) => `${call.method} ${call.path}`;

test.describe('the API refuses what the browser is not entitled to', () => {
  test('without a session every call is 401, and the app sends the visitor to the login form', async ({
    page,
  }) => {
    const today = localDate('UTC');
    await page.goto('/login');
    const reads = [
      '/auth/me',
      '/employees',
      '/employees/me',
      '/departments',
      '/shifts',
      '/users',
      '/roles',
      '/permissions',
      '/sites',
      '/organization',
      '/audit-logs',
      '/attendance',
      '/attendance/me',
      '/attendance/me/today',
      '/attendance/corrections',
      '/dashboard/summary',
      `/reports/attendance?from=${addDays(today, -7)}&to=${today}`,
      `/reports/working-hours?from=${addDays(today, -7)}&to=${today}`,
    ];
    for (const path of reads) {
      expect(await browserCall(page, { method: 'GET', path }), `GET ${path}`).toEqual({
        status: 401,
        code: 'UNAUTHENTICATED',
      });
    }
    const writes: Call[] = [
      {
        method: 'POST',
        path: '/employees',
        body: { employeeCode: 'X-1', firstName: 'No', lastName: 'Session' },
      },
      { method: 'POST', path: '/users', body: {} },
      { method: 'POST', path: '/attendance/check-in', body: {} },
      { method: 'POST', path: '/attendance/adjustments', body: {} },
      {
        method: 'POST',
        path: '/reports/exports',
        body: { report: 'attendance', filters: { from: today, to: today } },
      },
      { method: 'PATCH', path: '/organization', body: { name: 'Taken Over' } },
      { method: 'POST', path: '/auth/change-password', body: { currentPassword: 'a', newPassword: 'b' } },
    ];
    for (const call of writes) {
      expect(await browserCall(page, call), describe(call)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
    }

    await page.goto('/users-roles/users');
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fusers-roles%2Fusers$/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  test('each role is refused the calls its permissions do not cover', async ({
    page,
    admin,
    secondBrowser,
  }) => {
    test.slow();
    const timezone = (await me(admin)).organization.timezone;
    const today = localDate(timezone);
    const range = `from=${addDays(today, -7)}&to=${today}`;
    const employeeRole = await systemRole(admin, 'EMPLOYEE');
    const department = (await admin.list<{ id: string }>('/departments', { pageSize: 1 })).data[0]!;
    const outsider = await createEmployee(admin, {
      firstName: 'Outside',
      jobTitle: 'Not on the manager’s team',
    });
    const newEmployee = { employeeCode: `SEC-${Date.now()}`, firstName: 'Should', lastName: 'Not Exist' };
    const adjustment = {
      employeeId: outsider.id,
      localWorkDate: today,
      type: 'ADD_SESSION',
      reason: 'Should be refused',
      checkInAt: `${today}T03:30:00.000Z`,
      checkOutAt: `${today}T04:30:00.000Z`,
    };
    const exportRequest = { report: 'attendance', filters: { from: addDays(today, -7), to: today } };

    const get = (path: string): Call => ({ method: 'GET', path });
    const refusedByRole: Record<Exclude<SeedRole, 'superadmin'>, Call[]> = {
      employee: [
        get('/employees'),
        get('/departments'),
        get('/shifts'),
        get('/users'),
        get('/roles'),
        get('/permissions'),
        get('/sites'),
        get('/organization'),
        get('/audit-logs'),
        get('/attendance'),
        get('/attendance/corrections?scope=review'),
        get('/dashboard/summary'),
        get(`/reports/attendance?${range}`),
        get(`/reports/working-hours?${range}`),
        { method: 'POST', path: '/employees', body: newEmployee },
        { method: 'POST', path: '/attendance/adjustments', body: adjustment },
        { method: 'POST', path: '/reports/exports', body: exportRequest },
        { method: 'PATCH', path: '/organization', body: { name: 'Taken Over' } },
      ],
      operator: [
        get('/employees'),
        get('/users'),
        get('/roles'),
        get('/audit-logs'),
        get('/attendance'),
        get('/organization'),
        get(`/reports/attendance?${range}`),
        { method: 'POST', path: '/departments', body: { name: 'Should Not Exist' } },
        { method: 'POST', path: '/reports/exports', body: exportRequest },
      ],
      manager: [
        get('/users'),
        get('/roles'),
        get('/permissions'),
        get('/audit-logs'),
        get('/organization'),
        { method: 'POST', path: '/employees', body: newEmployee },
        {
          method: 'PATCH',
          path: `/departments/${department.id}`,
          body: { description: 'Changed by a manager' },
        },
        { method: 'POST', path: '/attendance/adjustments', body: adjustment },
        { method: 'POST', path: '/users', body: {} },
      ],
      auditor: [
        { method: 'POST', path: '/employees', body: newEmployee },
        {
          method: 'PATCH',
          path: `/departments/${department.id}`,
          body: { description: 'Changed by an auditor' },
        },
        { method: 'POST', path: '/sites', body: { name: 'Should Not Exist' } },
        { method: 'POST', path: '/users', body: {} },
        {
          method: 'POST',
          path: '/roles',
          body: { name: 'Should Not Exist', dataScope: 'SELF', permissions: [] },
        },
        { method: 'POST', path: '/attendance/adjustments', body: adjustment },
        { method: 'POST', path: '/attendance/check-in', body: {} },
        { method: 'POST', path: '/reports/exports', body: exportRequest },
        { method: 'PATCH', path: '/organization', body: { name: 'Taken Over' } },
      ],
      admin: [
        {
          method: 'POST',
          path: '/roles',
          body: { name: 'Should Not Exist', dataScope: 'SELF', permissions: [] },
        },
        { method: 'PATCH', path: `/roles/${employeeRole.id}`, body: { description: 'Changed by an admin' } },
        { method: 'DELETE', path: `/roles/${employeeRole.id}` },
        { method: 'PATCH', path: '/organization', body: { name: 'Taken Over' } },
      ],
    };

    for (const [role, calls] of Object.entries(refusedByRole) as [SeedRole, Call[]][]) {
      const browser = await secondBrowser();
      await signIn(browser.page, role, '/account/security');
      for (const call of calls) {
        expect(await browserCall(browser.page, call), `${role}: ${describe(call)}`).toEqual({
          status: 403,
          code: 'FORBIDDEN',
        });
      }
      await browser.context.close();
    }

    // Data scope: a record outside a manager's team does not exist for them.
    await signIn(page, 'manager', '/account/security');
    expect((await browserCall(page, get(`/employees/${outsider.id}`))).status).toBe(404);
    expect((await browserCall(page, get(`/attendance?employeeId=${outsider.id}&${range}`))).status).toBe(200);
    const visible = await page.evaluate(
      async (url) =>
        ((await (await fetch(url, { credentials: 'include' })).json()) as { meta: { total: number } }).meta
          .total,
      `${API_BASE}/employees?q=${outsider.employeeCode}`,
    );
    expect(visible).toBe(0);

    // Nothing of the above was stored.
    expect((await admin.list('/employees', { q: newEmployee.employeeCode })).meta.total).toBe(0);
    expect((await admin.list('/departments', { q: 'Should Not Exist' })).meta.total).toBe(0);
    expect((await admin.list('/sites', { q: 'Should Not Exist' })).meta.total).toBe(0);
    expect((await admin.list('/roles', { q: 'Should Not Exist' })).meta.total).toBe(0);
    expect((await admin.get<{ name: string }>('/organization')).name).not.toBe('Taken Over');
  });

  test('a change without the CSRF token is refused, also for a signed-in administrator', async ({
    page,
    admin,
  }) => {
    await signIn(page, 'admin', '/account/security');
    const create: Call = { method: 'POST', path: '/departments', body: { name: 'Forged Department' } };
    expect(await browserCall(page, create, 'none')).toEqual({ status: 403, code: 'CSRF_FAILED' });
    expect(await browserCall(page, create, 'bogus')).toEqual({ status: 403, code: 'CSRF_FAILED' });
    expect(await browserCall(page, { method: 'POST', path: '/auth/logout' }, 'none')).toEqual({
      status: 403,
      code: 'CSRF_FAILED',
    });
    expect((await admin.list('/departments', { q: 'Forged Department' })).meta.total).toBe(0);
    // The session survived the forged sign-out.
    expect((await browserCall(page, { method: 'GET', path: '/auth/me' })).status).toBe(200);
  });

  test('a page of another site can neither read the API nor act with the user’s session', async ({
    page,
    admin,
  }) => {
    await signIn(page, 'admin', '/account/security');
    await expect(page.getByRole('form', { name: 'Password' })).toBeVisible();

    await page
      .context()
      .route('http://other-site.example/**', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Another site</title><p>hello</p>',
        }),
      );
    const foreign = await page.context().newPage();
    await foreign.goto('http://other-site.example/');
    const outcome = await foreign.evaluate(async (base) => {
      const attempt = async (run: () => Promise<Response>): Promise<string> => {
        try {
          const response = await run();
          return `${response.type}:${response.status}`;
        } catch (error) {
          return `blocked:${(error as Error).name}`;
        }
      };
      return {
        // Reading with credentials: the browser refuses to hand the response to this origin.
        read: await attempt(() => fetch(`${base}/auth/me`, { credentials: 'include' })),
        // A classic form-style forgery (no preflight): at best sent blind, never with an answer…
        forgedCreate: await attempt(() =>
          fetch(`${base}/departments`, {
            method: 'POST',
            mode: 'no-cors',
            credentials: 'include',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ name: 'Forged Cross Site' }),
          }),
        ),
        forgedLogout: await attempt(() =>
          fetch(`${base}/auth/logout`, { method: 'POST', mode: 'no-cors', credentials: 'include' }),
        ),
      };
    }, API_BASE);
    expect(outcome.read).toBe('blocked:TypeError');
    // (Opaque, or stopped by the browser because of the API's Cross-Origin-Resource-Policy.)
    expect(outcome.forgedCreate).toMatch(/^(opaque:0|blocked:TypeError)$/);
    expect(outcome.forgedLogout).toMatch(/^(opaque:0|blocked:TypeError)$/);
    await foreign.close();

    // …and without any effect: nothing was created and the user is still signed in.
    expect((await admin.list('/departments', { q: 'Forged Cross Site' })).meta.total).toBe(0);
    expect((await browserCall(page, { method: 'GET', path: '/auth/me' })).status).toBe(200);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Employees' }).click();
    await expect(page.getByRole('table', { name: 'Employees' })).toBeVisible();
  });
});
