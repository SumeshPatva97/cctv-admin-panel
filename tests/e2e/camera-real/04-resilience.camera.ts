import {
  ApiSession,
  expect,
  expectPlayerState,
  expectRealVideo,
  expectToast,
  playerIn,
  playerState,
  recordWhep,
  shownVideo,
  signIn,
  test,
  tileOf,
  trackErrors,
  type CameraRecord,
} from './support/fixtures';
import { startCameraStream, stopCameraStream, viewerSessionIds } from './support/lab';

/**
 * What a viewer sees when things change under a running stream: the camera stops sending,
 * an administrator ends the session, an administrator disables the camera. Nothing here
 * reloads the page — every change arrives by itself.
 */

/** A marker that only survives as long as the document does: proves there was no reload. */
async function markDocument(page: import('@playwright/test').Page): Promise<string> {
  const marker = `doc-${Date.now()}`;
  await page.evaluate((value) => {
    (window as unknown as { __document: string }).__document = value;
  }, marker);
  return marker;
}
const documentMarker = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __document?: string }).__document ?? null);

test.describe('a running stream follows what happens to the camera', () => {
  let yard: CameraRecord;
  let gate: CameraRecord;

  test.beforeAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    const api = await ApiSession.as('superadmin');
    // Their own cameras, so the seed cameras stay as they are for the other tests.
    yard = await api.registerCamera('yard vp8', 'Head Office', '/vp8');
    gate = await api.registerCamera('side gate', 'Head Office', '/h264');
    yard = await api.waitForStatus(yard.id, ['ONLINE']);
    gate = await api.waitForStatus(gate.id, ['ONLINE']);
    await api.dispose();
  });

  test.afterAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    await startCameraStream('vp8');
    const api = await ApiSession.as('superadmin');
    for (const camera of [yard, gate]) await api.raw('DELETE', `/cameras/${camera.id}`);
    await api.dispose();
  });

  test('the camera stops sending → the tile says offline and the status follows; it comes back → live again', async ({
    page,
    api,
  }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', '/live-monitoring?layout=9');
    const tile = tileOf(page, yard.id);
    await tile.scrollIntoViewIfNeeded();
    await expectRealVideo(tile);
    await expect(tile).toContainText('Online');
    const marker = await markDocument(page);

    const stoppedAt = Date.now();
    await stopCameraStream('vp8');
    try {
      // The gateway drops the viewer; the player notices the frames stopped and says so.
      await expectPlayerState(tile, 'offline', 40_000);
      const offlineAfterMs = Date.now() - stoppedAt;
      await expect(tile).toContainText('Camera offline');
      await expect(playerIn(tile).getByRole('button', { name: 'Try again' })).toBeVisible();
      // No picture is left on screen in that state (not even a frozen last frame).
      expect(await shownVideo(tile)).toBeNull();

      // The scheduled health check finds the stream gone: the badge on the tile changes by itself.
      await api.waitForStatus(yard.id, ['ERROR', 'OFFLINE'], 60_000);
      await expect(tile.getByText(/^(Error|Offline)$/).first()).toBeVisible({ timeout: 20_000 });
      // While the camera is away the player keeps trying on its own (new sessions, refused by the gateway).
      await expect
        .poll(() => traffic.sessions.filter((session) => session.cameraId === yard.id).length, {
          timeout: 40_000,
        })
        .toBeGreaterThan(1);
      expect(await playerState(tile)).toMatch(/offline|loading/);
      test.info().annotations.push({
        type: 'evidence',
        description: `offline shown ${offlineAfterMs} ms after the stream stopped`,
      });
    } finally {
      await startCameraStream('vp8');
    }

    // The camera is back: the tile recovers without a click and without a reload.
    const restartedAt = Date.now();
    await expectRealVideo(tile, 90_000);
    test.info().annotations.push({
      type: 'evidence',
      description: `live again ${Date.now() - restartedAt} ms after the stream restarted`,
    });
    await api.waitForStatus(yard.id, ['ONLINE'], 60_000);
    await expect(tile.getByText('Online', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    expect(await documentMarker(page)).toBe(marker);
    expect(errors).toEqual([]);
  });

  test('an administrator ends the session → "Access revoked" at once; the viewer can ask again', async ({
    page,
    api,
  }) => {
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', '/live-monitoring?layout=9');
    const tile = tileOf(page, gate.id);
    await tile.scrollIntoViewIfNeeded();
    await expectRealVideo(tile);
    const marker = await markDocument(page);
    const session = traffic.sessions.find((entry) => entry.cameraId === gate.id)!;
    expect(await viewerSessionIds()).toContain(session.sessionId);

    const revokedAt = Date.now();
    expect((await api.raw('DELETE', `/stream-sessions/${session.sessionId}`)).status()).toBe(204);
    // Realtime (`stream.session_revoked`): long before the 8 s the player needs to notice stalled video.
    await expectPlayerState(tile, 'permission_denied', 5_000);
    expect(Date.now() - revokedAt).toBeLessThan(5_000);
    await expect(tile).toContainText('Access revoked');
    await expect(tile).toContainText('withdrawn while you were watching');
    await expect(playerIn(tile).locator('video[aria-hidden="false"]')).toHaveCount(0);
    await expect.poll(async () => (await viewerSessionIds()).includes(session.sessionId)).toBe(false);
    // It stays that way (no automatic retry after a revocation)…
    await page.waitForTimeout(3_000);
    expect(await playerState(tile)).toBe('permission_denied');
    expect(traffic.sessions.filter((entry) => entry.cameraId === gate.id)).toHaveLength(1);

    // …until the viewer asks again: the permission is still there, so a new session plays.
    await playerIn(tile).getByRole('button', { name: 'Check again' }).click();
    await expectRealVideo(tile);
    expect(traffic.sessions.filter((entry) => entry.cameraId === gate.id)).toHaveLength(2);
    expect(await documentMarker(page)).toBe(marker);
    expect(errors).toEqual([]);
  });

  test('an administrator disables the camera in another browser → the operator tile shows it without a reload; enabling brings the video back', async ({
    page,
    api,
    secondBrowser,
  }) => {
    test.setTimeout(180_000);
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', '/live-monitoring?layout=9');
    const tile = tileOf(page, gate.id);
    await tile.scrollIntoViewIfNeeded();
    await expectRealVideo(tile);
    const marker = await markDocument(page);
    const session = traffic.sessions.filter((entry) => entry.cameraId === gate.id).at(-1)!;

    // Every state the tile's player goes through from here on.
    await playerIn(tile).evaluate((player) => {
      const states: string[] = [];
      (window as unknown as { __states: string[] }).__states = states;
      new MutationObserver(() => states.push(player.getAttribute('data-player-state') ?? '')).observe(
        player,
        {
          attributes: true,
          attributeFilter: ['data-player-state'],
        },
      );
    });

    // The administrator, on another device, disables the camera through the UI.
    const admin = await secondBrowser();
    await signIn(admin.page, 'admin', `/cameras/${gate.id}`);
    await expect(admin.page.getByRole('heading', { level: 1, name: gate.name })).toBeVisible();
    await admin.page.getByRole('button', { name: 'More' }).click();
    await admin.page.getByRole('menuitem', { name: 'Disable camera' }).click();
    const confirm = admin.page.getByRole('alertdialog', { name: 'Disable camera' });
    await expect(confirm).toContainText('anyone watching it now is disconnected');
    const disabledAt = Date.now();
    await confirm.getByRole('button', { name: 'Disable camera' }).click();
    await expectToast(admin.page, `${gate.name} disabled`);

    // The operator: the video is gone and the tile explains why — within seconds, no reload.
    await expectPlayerState(tile, 'camera_disabled', 5_000);
    const shownAfterMs = Date.now() - disabledAt;
    expect(shownAfterMs).toBeLessThan(5_000);
    await expect(tile).toContainText('Camera disabled');
    await expect(tile).toContainText('An administrator has disabled this camera');
    await expect(tile.getByText('Disabled', { exact: true })).toBeVisible();
    await expect(tile.getByRole('heading', { name: gate.name })).toBeVisible();
    await expect(playerIn(tile).locator('video[aria-hidden="false"]')).toHaveCount(0);
    const states = await page.evaluate(() => (window as unknown as { __states: string[] }).__states);
    // Straight from live to "Camera disabled" — never "offline", "loading" or "Access revoked" first.
    expect([...new Set(states)]).toEqual(['camera_disabled']);
    expect(await documentMarker(page)).toBe(marker);
    // The gateway no longer has the viewer, and the API refuses a new session for this camera.
    await expect.poll(async () => (await viewerSessionIds()).includes(session.sessionId)).toBe(false);
    const operator = await ApiSession.as('operator');
    expect((await operator.raw('POST', `/cameras/${gate.id}/stream-session`)).status()).toBe(409);
    await operator.dispose();
    // The tile does not hammer the API while the camera is disabled.
    const sessionsWhileDisabled = traffic.sessions.filter((entry) => entry.cameraId === gate.id).length;
    await page.waitForTimeout(3_000);
    expect(traffic.sessions.filter((entry) => entry.cameraId === gate.id)).toHaveLength(
      sessionsWhileDisabled,
    );
    expect(await playerState(tile)).toBe('camera_disabled');
    test.info().annotations.push({
      type: 'evidence',
      description: `disabled state shown after ${shownAfterMs} ms; states: ${states.join(' → ')}`,
    });

    // Enabled again: the same tile plays again by itself.
    await admin.page.getByRole('button', { name: 'More' }).click();
    await admin.page.getByRole('menuitem', { name: 'Enable camera' }).click();
    await expectToast(admin.page, `${gate.name} enabled`);
    await api.waitForStatus(gate.id, ['ONLINE'], 60_000);
    await expectRealVideo(tile, 60_000);
    await expect(tile.getByText('Online', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    expect(await documentMarker(page)).toBe(marker);
    expect(errors).toEqual([]);
  });
});
