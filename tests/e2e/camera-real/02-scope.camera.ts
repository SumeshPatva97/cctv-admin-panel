import { ApiSession, expect, signIn, test, tileOf, trackErrors, type CameraRecord } from './support/fixtures';
import { BROWSER_API_BASE } from './support/lab';

/**
 * Who sees which camera, on the real API: the operator's role is granted on the site
 * "Head Office" only; the employee has no camera permission at all.
 */
test.describe('camera scope in the web app', () => {
  test('the operator sees only Head Office cameras — in Cameras, in Live Monitoring and by direct URL', async ({
    page,
    api,
  }) => {
    const errors = trackErrors(page);
    const lobby = await api.seededCamera('Lobby Entrance');
    const dock = await api.seededCamera('Loading Dock');
    expect(lobby.site.name).toBe('Head Office');
    expect(dock.site.name).toBe('Warehouse');
    // What the organization has, to compare with what the operator is given.
    const everything = (await api.list<CameraRecord>('/cameras', { pageSize: 100 })).data;
    const headOffice = everything.filter((camera) => camera.site.name === 'Head Office');
    expect(everything.length).toBeGreaterThan(headOffice.length);

    // Cameras: every row is a Head Office camera; nothing to manage; no connection details.
    const listed = page.waitForResponse(
      (response) => response.url().startsWith(`${BROWSER_API_BASE}/cameras?`) && response.status() === 200,
    );
    await signIn(page, 'operator', '/cameras');
    const fromApi = (await (await listed).json()) as { data: CameraRecord[]; meta: { total: number } };
    expect(fromApi.meta.total).toBe(headOffice.length);
    expect(fromApi.data.every((camera) => camera.site.name === 'Head Office')).toBe(true);
    expect(fromApi.data.every((camera) => camera.connection === undefined && !camera.canManage)).toBe(true);

    const table = page.getByRole('table', { name: 'Cameras' });
    await expect(table.getByRole('rowheader')).toHaveCount(headOffice.length);
    await expect(table.getByRole('row', { name: /Lobby Entrance/ })).toContainText('Head Office');
    await expect(table.getByRole('row', { name: /Parking Gate/ })).toContainText('Head Office');
    await expect(table.getByText('Loading Dock')).toHaveCount(0);
    await expect(table.getByText('Warehouse')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Register camera' })).toHaveCount(0);
    await expect(table.getByRole('columnheader', { name: 'Host' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0);

    // Its own camera opens — without connection details, assignments or management actions.
    await table.getByRole('link', { name: 'Lobby Entrance' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Lobby Entrance' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Recent health checks' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Test connection' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Connection' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Assigned users' })).toHaveCount(0);

    // Another site's camera by direct URL: the not-found state (the API answers 404, not 403).
    const refused = page.waitForResponse(
      (response) => response.url() === `${BROWSER_API_BASE}/cameras/${dock.id}`,
    );
    await page.goto(`/cameras/${dock.id}`);
    expect((await refused).status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Camera not found' })).toBeVisible();
    await expect(page.getByText('Error 404')).toBeVisible();
    await expect(page.getByText('Loading Dock')).toHaveCount(0);

    // Live Monitoring: one tile per Head Office camera it may watch, none from the Warehouse.
    await page.goto('/live-monitoring?layout=9');
    const wall = page.getByRole('list', { name: 'Cameras' });
    await expect(tileOf(page, lobby.id)).toBeVisible();
    await expect(tileOf(page, dock.id)).toHaveCount(0);
    const viewable = headOffice.filter((camera) => camera.status !== 'DISABLED');
    await expect(wall.locator('[data-camera-id]')).toHaveCount(Math.min(9, viewable.length));
    await expect(page.getByText(`${viewable.length} cameras you can watch`)).toBeVisible();
    for (const tile of await wall.locator('[data-camera-id]').all())
      await expect(tile).toContainText('Head Office');

    // The API refuses a stream session for the other site's camera as well (404).
    const operator = await ApiSession.as('operator');
    expect((await operator.raw('POST', `/cameras/${dock.id}/stream-session`)).status()).toBe(404);
    await operator.dispose();
    expect(errors).toEqual([]);
  });

  test('an employee gets the 403 page for Cameras and Live Monitoring, and no camera data is requested', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const cameraCalls: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/v1\/(cameras|stream-sessions)/.test(request.url())) cameraCalls.push(request.url());
    });

    await signIn(page, 'employee', '/cameras');
    await expect(
      page.getByRole('heading', { level: 1, name: 'You do not have access to this page' }),
    ).toBeVisible();
    await expect(page.getByText('Error 403')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Cameras' })).toHaveCount(0);

    await page.goto('/live-monitoring');
    await expect(
      page.getByRole('heading', { level: 1, name: 'You do not have access to this page' }),
    ).toBeVisible();
    await expect(page.locator('[data-camera-id]')).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);

    const navigation = page.getByRole('navigation', { name: 'Main' });
    await expect(navigation.getByRole('link', { name: 'Cameras' })).toHaveCount(0);
    await expect(navigation.getByRole('link', { name: 'Live Monitoring' })).toHaveCount(0);
    expect(cameraCalls).toEqual([]);

    // And the API itself says 403 to this user.
    const employee = await ApiSession.as('employee');
    expect((await employee.raw('GET', '/cameras')).status()).toBe(403);
    await employee.dispose();
    expect(errors).toEqual([]);
  });
});
