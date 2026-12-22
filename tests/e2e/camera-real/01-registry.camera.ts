import type { Page } from '@playwright/test';
import {
  ApiSession,
  choose,
  expect,
  expectToast,
  signIn,
  test,
  trackErrors,
  type CameraRecord,
} from './support/fixtures';
import {
  API_BASE,
  BROWSER_API_BASE,
  BROWSER_API_ORIGIN,
  FAKE_CAMERA,
  PROXIED,
  SEED_PASSWORD,
  SEED_USERS,
  WEB_ORIGIN,
  cameraName,
} from './support/lab';

/**
 * Camera management against the real API: the browser on http://localhost:5174 talks to the
 * API on http://localhost:4100 (another origin; with `CAMERA_REAL_PROXY=1` through the dev
 * server's proxy instead), an administrator registers a camera through
 * the form, tests the connection through the real gateway, and nothing secret is shown back.
 */

const WRONG_PASSWORD = 'definitely-not-the-password';

/** Everything the API answered to this page (bodies), to prove what never comes back. */
function recordApiResponses(page: Page): { url: string; status: number; body: string }[] {
  const seen: { url: string; status: number; body: string }[] = [];
  page.on('response', (response) => {
    if (!response.url().startsWith(BROWSER_API_BASE)) return;
    void response
      .text()
      .then((body) => seen.push({ url: response.url(), status: response.status(), body }))
      .catch(() => undefined);
  });
  return seen;
}

test.describe('camera registry on the real stack', () => {
  test.beforeAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    const api = await ApiSession.as('superadmin');
    await api.removeSuiteCameras();
    await api.dispose();
  });

  test('the dev setup works (two origins, or the dev proxy): form sign-in, cookies, CORS, CSRF and the realtime socket', async ({
    page,
    context,
  }) => {
    const errors = trackErrors(page);
    const socket = page.waitForEvent('websocket', (ws) =>
      ws.url().includes(`:${new URL(BROWSER_API_ORIGIN).port}/socket.io`),
    );
    const loginResponse = page.waitForResponse(
      (response) =>
        response.url() === `${BROWSER_API_BASE}/auth/login` && response.request().method() === 'POST',
    );

    await page.goto('/cameras');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByLabel('Email').fill(SEED_USERS.admin);
    await page.getByLabel('Password', { exact: true }).fill(SEED_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    const login = await loginResponse;
    expect(login.status()).toBe(200);
    if (!PROXIED) {
      // Two origins: the API allows exactly this one, with credentials.
      const headers = await login.allHeaders();
      expect(headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
      expect(headers['access-control-allow-credentials']).toBe('true');
    }
    // The mutation carried the CSRF header that matches the readable cookie.
    // Asked for the refresh path, or the path-scoped refresh cookie would not be listed.
    const cookies = await context.cookies(`${BROWSER_API_BASE}/auth/refresh`);
    const cookie = (name: string) => cookies.find((candidate) => candidate.name === name);
    expect(await login.request().headerValue('x-csrf-token')).toBe(cookie('cctv_csrf')?.value);
    expect(cookie('cctv_at')).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie('cctv_rt')).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/v1/auth' });
    expect(cookie('cctv_csrf')).toMatchObject({ httpOnly: false, sameSite: 'Lax' });

    // Signed in and back on the page that was asked for; data arrives with the cookie.
    await expect(page.getByRole('heading', { level: 1, name: 'Cameras' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Cameras' }).getByRole('rowheader').first()).toBeVisible();
    // The Socket.IO connection (to the API origin, or through the proxy) is a real websocket,
    // authenticated by the cookie.
    expect((await socket).url()).toContain('/socket.io');

    // Another origin gets neither CORS headers nor a mutation through, even with the cookies.
    const foreign = 'http://localhost:5999';
    const read = await page.request.get(`${API_BASE}/cameras`, { headers: { Origin: foreign } });
    expect(read.headers()['access-control-allow-origin']).toBeUndefined();
    const write = await page.request.post(`${API_BASE}/cameras`, {
      headers: { Origin: foreign, 'X-CSRF-Token': cookie('cctv_csrf')?.value ?? '' },
      data: {
        name: 'never created',
        siteId: '00000000-0000-4000-8000-000000000000',
        host: '127.0.0.1',
        rtspPath: '/x',
      },
    });
    expect(write.status()).toBe(403);
    expect(errors).toEqual([]);
  });

  test('an administrator registers a camera through the form, tests the connection, and never sees the credentials again', async ({
    page,
    api,
  }) => {
    test.slow();
    const errors = trackErrors(page);
    const responses = recordApiResponses(page);
    const name = cameraName('front desk');
    await signIn(page, 'admin', '/cameras');
    await expect(page.getByRole('heading', { level: 1, name: 'Cameras' })).toBeVisible();

    await page.getByRole('button', { name: 'Register camera' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Register camera' });

    // 1. Client-side validation: nothing is sent, every required field says what is missing.
    await dialog.getByRole('button', { name: 'Register camera' }).click();
    await expect(dialog.getByLabel(/^Name/)).toHaveAccessibleDescription(/Enter a camera name/);
    await expect(dialog.getByLabel(/^Host/)).toHaveAccessibleDescription(
      /Enter the camera host name or IP address/,
    );
    await expect(dialog.getByLabel(/^RTSP path/)).toHaveAccessibleDescription(/Enter the RTSP path/);
    expect(
      responses.filter((response) => response.url.endsWith('/cameras') && response.status >= 400),
    ).toEqual([]);

    await dialog.getByLabel(/^Name/).fill(name);
    await choose(page, dialog.getByRole('combobox', { name: /^Site/ }), 'Head Office');
    await dialog.getByLabel(/^Location/).fill('Reception');
    await dialog.getByLabel(/^Port/).fill(String(FAKE_CAMERA.port));
    await dialog.getByLabel(/^RTSP path/).fill('/h264');

    // 2. The API's 422 (address outside the allowed camera networks) lands on the Host field.
    await dialog.getByLabel(/^Host/).fill('10.0.0.5');
    await dialog.getByRole('button', { name: 'Register camera' }).click();
    await expect(dialog.getByLabel(/^Host/)).toHaveAccessibleDescription(
      /outside the allowed camera networks/,
    );
    await expect(dialog).toBeVisible();

    // 3. The API's 400 for a value only the server rejects lands on its field too.
    await dialog.getByLabel(/^Host/).fill(FAKE_CAMERA.host);
    await dialog.getByLabel(/^Username/).fill('cam\tuser');
    await dialog.getByRole('button', { name: 'Register camera' }).click();
    await expect(dialog.getByLabel(/^Username/)).toHaveAccessibleDescription(/control characters/);
    expect(responses.find((response) => response.status === 400)?.body).toContain('VALIDATION_ERROR');
    expect(responses.find((response) => response.status === 422)?.body).toContain('TARGET_NOT_ALLOWED');

    // 4. Valid: registered as Pending, then provisioned and checked — the row follows without a reload.
    await dialog.getByLabel(/^Username/).fill(FAKE_CAMERA.username);
    await dialog.getByLabel(/^Password/).fill(FAKE_CAMERA.password);
    await expect(dialog.getByLabel(/^Password/)).toHaveAttribute('type', 'password');
    await dialog.getByRole('button', { name: 'Register camera' }).click();
    await expectToast(page, `${name} registered`);
    await expect(dialog).toBeHidden();

    await page.getByRole('searchbox', { name: 'Search' }).fill(name);
    const row = page.getByRole('table', { name: 'Cameras' }).getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('Head Office');
    await expect(row).toContainText('Online', { timeout: 30_000 });
    await expect(row).toContainText(`${FAKE_CAMERA.host}:${FAKE_CAMERA.port}`);

    const stored = (await api.list<CameraRecord>('/cameras', { q: name })).data[0]!;
    expect(stored).toMatchObject({
      name,
      status: 'ONLINE',
      connection: { host: FAKE_CAMERA.host, port: FAKE_CAMERA.port, transport: 'TCP', hasCredentials: true },
    });

    // 5. The camera page: connection without secrets.
    await row.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText('Stored', { exact: true })).toBeVisible();
    await expect(page.getByText('Not shown', { exact: true })).toBeVisible();

    // 6. Test connection through the real gateway.
    await page.getByRole('button', { name: 'Test connection' }).click();
    const result = page.getByRole('region', { name: 'Connection test' });
    await expect(result).toContainText('Connection successful', { timeout: 25_000 });
    await expect(result).toContainText('Result code OK');

    // 7. Health panel: the status and the checks made so far, the manual one included.
    const health = page.getByRole('table', { name: 'Recent health checks' });
    await expect(health.getByRole('row').filter({ hasText: 'Manual test' }).first()).toContainText(
      'Connection successful',
    );
    await expect(health.getByRole('row').filter({ hasText: 'Scheduled check' }).first()).toBeVisible();

    // 8. Editing: the secret fields are empty and stay out of the request unless typed.
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit camera' });
    await expect(edit.getByLabel(/^Host/)).toHaveValue(FAKE_CAMERA.host);
    await expect(edit.getByLabel(/^RTSP path/)).toHaveValue('');
    await expect(edit.getByLabel(/^Username/)).toHaveValue('');
    await expect(edit.getByLabel(/^Password/)).toHaveValue('');
    await edit.getByLabel(/^Location/).fill('Reception desk');
    const patch = page.waitForRequest((request) => request.method() === 'PATCH');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    expect((await patch).postDataJSON()).toEqual({ location: 'Reception desk' });
    await expectToast(page, `${name} updated`);
    // A change of the description fields does not re-provision the camera.
    expect((await api.get<CameraRecord>(`/cameras/${stored.id}`)).status).toBe('ONLINE');

    // 9. A wrong password: the test explains it; the right one fixes it.
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await edit.getByLabel(/^Password/).fill(WRONG_PASSWORD);
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(result).toContainText('Camera rejected the credentials', { timeout: 25_000 });
    await expect(result).toContainText('Result code AUTH_FAILED');
    await expect(health.getByRole('row').filter({ hasText: 'Manual test' }).first()).toContainText(
      'Camera rejected the credentials',
    );

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await edit.getByLabel(/^Password/).fill(FAKE_CAMERA.password);
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await expect(result).toContainText('Connection successful', { timeout: 25_000 });
    await api.waitForStatus(stored.id, ['ONLINE']);

    // 9b. Another host: the stored login does not travel with the camera. The API refuses a
    //     host-only change, the form asks for the login again and sends it with the new host.
    const otherSpelling = '::ffff:127.0.0.1'; // the same loopback device under another host value
    const hostOnly = await api.raw('PATCH', `/cameras/${stored.id}`, { host: otherSpelling });
    expect(hostOnly.status()).toBe(422);
    const refusal = (await hostOnly.json()) as { error: { code: string; details: { path: string }[] } };
    expect(refusal.error.code).toBe('UNPROCESSABLE');
    expect(refusal.error.details.map((detail) => detail.path)).toEqual(['username', 'password']);

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await edit.getByLabel(/^Host/).fill(otherSpelling);
    await expect(edit.getByText('Needed again because the host changed.', { exact: true })).toBeVisible();
    let patches = 0;
    const countPatches = (request: { method(): string }) => {
      if (request.method() === 'PATCH') patches += 1;
    };
    page.on('request', countPatches);
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit.getByText(/Enter it again: the host changed/)).toHaveCount(2);
    expect(patches).toBe(0);
    await edit.getByLabel(/^Username/).fill(FAKE_CAMERA.username);
    await edit.getByLabel(/^Password/).fill(FAKE_CAMERA.password);
    const moved = page.waitForRequest((request) => request.method() === 'PATCH');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    expect((await moved).postDataJSON()).toEqual({
      host: otherSpelling,
      username: FAKE_CAMERA.username,
      password: FAKE_CAMERA.password,
    });
    await expect(edit).toBeHidden();
    page.off('request', countPatches);
    await api.waitForStatus(stored.id, ['ONLINE']);

    // 10. Nothing the API answered, and nothing on the page, contains a credential, the RTSP
    //     path, an RTSP URL or the gateway path.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText('Stored', { exact: true })).toBeVisible();
    const html = await page.content();
    const answered = responses
      .map((response) => `${response.status} ${response.url} ${response.body}`)
      .join('\n');
    expect(responses.length).toBeGreaterThan(15);
    for (const secret of [
      FAKE_CAMERA.password,
      WRONG_PASSWORD,
      FAKE_CAMERA.username,
      'rtsp://',
      'rtspPath',
      '/h264',
      'cam_',
    ]) {
      expect(answered.includes(secret), `"${secret}" in an API response`).toBe(false);
      expect(html.includes(secret), `"${secret}" in the page`).toBe(false);
    }
    expect(errors).toEqual([]);
  });

  test('the camera list filters, sorts and pages through the real API', async ({ page, api }) => {
    test.slow();
    const errors = trackErrors(page);
    // Five more cameras at the Warehouse; "Parking Gate" (seed) is the one that is offline.
    const labels = ['list alpha', 'list bravo', 'list charlie', 'list delta', 'list echo'];
    for (const label of labels) await api.registerCamera(label, 'Warehouse', '/vp8');
    const parking = await api.seededCamera('Parking Gate');
    await api.waitForStatus(parking.id, ['OFFLINE']);
    const names = labels.map(cameraName);

    await signIn(page, 'admin', '/cameras');
    const table = page.getByRole('table', { name: 'Cameras' });
    const shownNames = () => table.getByRole('rowheader').getByRole('link').allTextContents();

    // Search (server-side `q`).
    await page.getByRole('searchbox', { name: 'Search' }).fill(cameraName('list'));
    await expect(table.getByRole('rowheader')).toHaveCount(5);
    expect(await shownNames()).toEqual(names);
    await expect(page).toHaveURL(/[?&]q=/);

    // Sort: the header toggles name ascending → descending; the server does the ordering.
    await table.getByRole('columnheader', { name: /Name/ }).getByRole('button').click();
    await expect(page).toHaveURL(/sort=name%3Adesc/);
    await expect(table.getByRole('rowheader').first()).toContainText(names[4]!);
    expect(await shownNames()).toEqual([...names].reverse());
    const fromApi = await api.list<CameraRecord>('/cameras', { q: cameraName('list'), sort: 'name:desc' });
    expect(fromApi.data.map((camera) => camera.name)).toEqual([...names].reverse());

    // Pagination: 10 per page is the smallest size, so page through everything instead.
    await page.goto('/cameras?pageSize=2&sort=name%3Aasc&q=' + encodeURIComponent(cameraName('list')));
    const paging = page.getByRole('navigation', { name: 'Cameras pagination' });
    await expect(paging).toContainText('Showing 1–2 of 5');
    await expect(paging).toContainText('Page 1 of 3');
    expect(await shownNames()).toEqual(names.slice(0, 2));
    await paging.getByRole('button', { name: 'Next' }).click();
    await expect(paging).toContainText('Showing 3–4 of 5');
    expect(await shownNames()).toEqual(names.slice(2, 4));
    await paging.getByRole('button', { name: 'Next' }).click();
    await expect(paging).toContainText('Page 3 of 3');
    expect(await shownNames()).toEqual(names.slice(4));
    await expect(paging.getByRole('button', { name: 'Next' })).toBeDisabled();
    await choose(page, paging.getByRole('combobox', { name: 'Rows per page' }), '10');
    await expect(paging).toContainText('Showing 1–5 of 5');

    // Filters: site and status, combined with each other.
    await page.goto('/cameras');
    const filters = page
      .getByRole('search', { name: 'Filter cameras' })
      .or(page.getByLabel('Filter cameras'));
    await choose(page, filters.getByRole('combobox', { name: 'Site' }).first(), 'Warehouse');
    await expect(page).toHaveURL(/siteId=/);
    // The previous page of rows stays up while the filtered one loads: wait for it to go.
    await expect(table.getByRole('row').filter({ hasText: 'Head Office' })).toHaveCount(0);
    await expect(table.getByRole('rowheader').first()).toBeVisible();
    const sitesShown = await table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader') })
      .allTextContents();
    expect(sitesShown.length).toBeGreaterThanOrEqual(6);
    expect(sitesShown.every((text) => text.includes('Warehouse') && !text.includes('Head Office'))).toBe(
      true,
    );

    await choose(page, filters.getByRole('combobox', { name: 'Site' }).first(), 'Head Office');
    // Let the site filter land before changing the next one. Two filter changes ~300 ms apart
    // were seen to lose the first: the URL had the new site, the list had not rendered it yet,
    // and the status change was built on the old query (`useListParams`, shared hook).
    await expect(table.getByRole('row').filter({ hasText: 'Warehouse' })).toHaveCount(0);
    await expect(table.getByRole('rowheader').first()).toBeVisible();
    await choose(page, filters.getByRole('combobox', { name: 'Status' }).first(), 'Offline');
    await expect(page).toHaveURL(/status=OFFLINE/);
    await expect(table.getByRole('rowheader')).toHaveCount(1);
    await expect(table.getByRole('rowheader')).toContainText('Parking Gate');
    await expect(table.getByRole('row', { name: /Parking Gate/ })).toContainText('Offline');

    // Nothing matches: the empty state offers to clear the filters.
    await page.getByRole('searchbox', { name: 'Search' }).fill('no camera has this name');
    await expect(page.getByText('No cameras match these filters')).toBeVisible();
    await table.getByRole('button', { name: 'Clear filters' }).click();
    await expect(table.getByRole('rowheader').first()).toBeVisible();
    await expect(page).not.toHaveURL(/status=|siteId=|q=/);

    for (const camera of fromApi.data) await api.delete(`/cameras/${camera.id}`);
    expect(errors).toEqual([]);
  });

  test('assignments editor: an assigned operator gains the camera, an unassigned one loses it', async ({
    page,
    api,
  }) => {
    const errors = trackErrors(page);
    const dock = await api.seededCamera('Loading Dock');
    const operator = await ApiSession.as('operator');
    // A Warehouse camera is outside the operator's site grant (Head Office).
    expect((await operator.raw('GET', `/cameras/${dock.id}`)).status()).toBe(404);

    await signIn(page, 'admin', `/cameras/${dock.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Loading Dock' })).toBeVisible();
    await expect(page.getByText('No explicit assignments')).toBeVisible();

    await page.getByRole('button', { name: 'Edit assignments' }).click();
    const editor = page.getByRole('dialog', { name: 'Edit camera assignments' });
    await editor.getByRole('searchbox', { name: 'Search users' }).fill(SEED_USERS.operator);
    await expect(editor.getByRole('checkbox')).toHaveCount(1);
    await editor.getByRole('checkbox').check();
    await expect(editor.getByText('1 user selected')).toBeVisible();
    await editor.getByRole('button', { name: 'Save assignments' }).click();
    await expectToast(page, 'Assignments for Loading Dock updated');
    await expect(page.getByRole('list', { name: 'Assigned users' })).toContainText(SEED_USERS.operator);

    const seen = await operator.get<CameraRecord>(`/cameras/${dock.id}`);
    expect(seen).toMatchObject({ canViewLive: true, canManage: false });
    expect(seen.connection).toBeUndefined();

    await page.getByRole('button', { name: 'Edit assignments' }).click();
    await expect(editor.getByText('1 user selected')).toBeVisible();
    await editor.getByRole('searchbox', { name: 'Search users' }).fill(SEED_USERS.operator);
    await editor.getByRole('checkbox').uncheck();
    await editor.getByRole('button', { name: 'Save assignments' }).click();
    await expectToast(page, 'Assignments for Loading Dock updated');
    await expect(page.getByText('No explicit assignments')).toBeVisible();
    expect((await operator.raw('GET', `/cameras/${dock.id}`)).status()).toBe(404);

    await operator.dispose();
    expect(errors).toEqual([]);
  });
});
