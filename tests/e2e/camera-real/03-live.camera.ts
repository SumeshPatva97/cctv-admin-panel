import {
  ApiSession,
  expect,
  expectPlayerState,
  expectRealVideo,
  peerReports,
  playerIn,
  recordWhep,
  signIn,
  test,
  tileOf,
  trackErrors,
  videoReports,
  type CameraRecord,
} from './support/fixtures';
import { GATEWAY_ORIGIN, viewerSessionIds } from './support/lab';

/**
 * Live view in the web app with nothing faked: the stream session comes from the API, the
 * WHEP negotiation goes to the real gateway, and the frames are decoded by the browser.
 */
test.describe('live view on the real stack', () => {
  let lobby: CameraRecord;
  let dock: CameraRecord;
  let h265: CameraRecord;

  test.beforeAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    const api = await ApiSession.as('superadmin');
    lobby = await api.waitForStatus((await api.seededCamera('Lobby Entrance')).id, ['ONLINE']);
    dock = await api.waitForStatus((await api.seededCamera('Loading Dock')).id, ['ONLINE']);
    // An H.265 camera at the Warehouse: the health check marks it ERROR (unsupported codec).
    h265 = await api.registerCamera('hevc yard', 'Warehouse', '/h265');
    h265 = await api.waitForStatus(h265.id, ['ERROR']);
    await api.dispose();
  });

  test.afterAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    const api = await ApiSession.as('superadmin');
    await api.raw('DELETE', `/cameras/${h265.id}`);
    await api.dispose();
  });

  test('a tile goes live with real decoded H.264 frames; video only, no audio, no controls; leaving the page ends the session', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', '/live-monitoring');

    const tile = tileOf(page, lobby.id);
    await expect(tile).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Lobby Entrance' })).toBeVisible();
    await expect(tile).toContainText('Head Office');
    await expect(tile).toContainText('Online');

    const live = await expectRealVideo(tile);
    expect(live.videoWidth).toBe(640);
    expect(live.videoHeight).toBe(360);
    await expect(tile.getByText('Live', { exact: true })).toBeVisible();

    // One stream session from the API, one WHEP POST to the gateway with a bearer token.
    const lobbySessions = traffic.sessions.filter((session) => session.cameraId === lobby.id);
    expect(lobbySessions).toHaveLength(1);
    const sessionId = lobbySessions[0]!.sessionId;
    const posts = traffic.posts.filter((post) => post.url.includes(`sid=${sessionId}`));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ bearer: true, status: 201, offered: ['video'] });
    expect(posts[0]!.url.startsWith(`${GATEWAY_ORIGIN}/cam_`)).toBe(true);
    // The token is only ever a header: never in a URL the page requested.
    expect(traffic.posts.every((post) => !/token=/i.test(post.url))).toBe(true);

    // What the browser negotiated and receives: one recvonly video transceiver, H.264, no audio.
    const playing = (await peerReports(page)).filter((report) => report.connectionState === 'connected');
    const peer = playing.find((report) => report.video?.frameWidth === 640);
    expect(peer, JSON.stringify(playing)).toBeDefined();
    expect(peer!.transceivers).toEqual(['video:recvonly']);
    expect(peer!.offered).toEqual(['video']);
    expect(peer!.answered).toEqual(['video']);
    expect(peer!.video?.codec).toBe('video/H264');
    expect(peer!.video?.framesDecoded).toBeGreaterThan(10);
    expect(peer!.audioInbound).toBe(false);
    for (const report of await peerReports(page)) {
      expect(report.offered.includes('audio'), 'no audio is ever offered').toBe(false);
      expect(report.audioInbound).toBe(false);
    }
    test.info().annotations.push({
      type: 'evidence',
      description:
        `${live.videoWidth}x${live.videoHeight} ${peer!.video?.codec}, framesDecoded ${peer!.video?.framesDecoded}, ` +
        `transceivers ${peer!.transceivers.join(',')}, offer m-lines ${peer!.offered.join(',')}, audio inbound ${peer!.audioInbound}`,
    });
    // The element: muted, no controls, a video track and no audio track.
    const shown = (await videoReports(tile)).find((video) => video.shown)!;
    expect(shown).toMatchObject({
      muted: true,
      hasControls: false,
      audioTracks: 0,
      videoTracks: 1,
      paused: false,
    });

    // The gateway holds this viewer under the session the API issued.
    expect(await viewerSessionIds()).toContain(sessionId);

    // Leaving the page: the WHEP resource is deleted, the stream session revoked, the viewer gone.
    await page.getByRole('link', { name: 'Camera list' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cameras' })).toBeVisible();
    await expect
      .poll(async () => (await viewerSessionIds()).includes(sessionId), { timeout: 10_000 })
      .toBe(false);
    await expect
      .poll(() => traffic.revoked.find((entry) => entry.sessionId === sessionId)?.status ?? null)
      .toBe(204);
    // The browser also deletes its WHEP resource; 404 when the API's kick got there first.
    await expect.poll(() => traffic.deletes.map((entry) => entry.status)).not.toContain(null);
    expect(traffic.deletes.length).toBeGreaterThan(0);
    for (const entry of traffic.deletes) expect([200, 404]).toContain(entry.status);
    expect(errors).toEqual([]);
  });

  test('focused view and browser full screen keep the camera identity and the same stream', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', '/live-monitoring');
    const tile = tileOf(page, lobby.id);
    await expectRealVideo(tile);
    // The focused camera must keep its one stream; the tiles behind it are paused meanwhile
    // (not on screen) and ask for a new session when they come back — those do not count.
    const lobbySessions = () => traffic.sessions.filter((session) => session.cameraId === lobby.id);
    expect(lobbySessions()).toHaveLength(1);

    await tile.getByRole('button', { name: 'Focus on Lobby Entrance' }).click();
    const focused = page.getByRole('dialog', { name: 'Lobby Entrance — focused view' });
    await expect(focused).toBeVisible();
    await expect(focused).toHaveAttribute('data-camera-id', lobby.id);

    await focused.getByRole('button', { name: 'Full screen' }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-camera-id') ?? null))
      .toBe(lobby.id);
    // Inside the full-screen element: which camera, where, its status and the last health check.
    const identity = await page.evaluate(() => {
      const element = document.fullscreenElement!;
      return {
        heading: element.querySelector('h2')?.textContent ?? '',
        text: element.textContent ?? '',
        videos: element.querySelectorAll('video').length,
        playerState: element.querySelector('[data-player-state]')?.getAttribute('data-player-state'),
      };
    });
    expect(identity.heading).toBe('Lobby Entrance');
    expect(identity.text).toContain('Head Office');
    expect(identity.text).toContain('Online');
    expect(identity.text).toContain('Last check:');
    expect(identity.playerState).toBe('live');
    await expect(focused.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
    // Still the same stream (no new negotiation), still decoding.
    await expectRealVideo(focused);
    expect(lobbySessions()).toHaveLength(1);

    await focused.getByRole('button', { name: 'Exit full screen' }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await focused.getByRole('button', { name: 'Close focused view' }).click();
    await expect(page.getByRole('dialog', { name: 'Lobby Entrance — focused view' })).toHaveCount(0);
    await expectRealVideo(tileOf(page, lobby.id));
    expect(lobbySessions()).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('the VP8 camera plays; the H.265 camera shows the unsupported-format state', async ({ page, api }) => {
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'admin', `/live-monitoring?siteId=${await api.siteId('Warehouse')}`);

    const vp8 = tileOf(page, dock.id);
    await expect(vp8.getByRole('heading', { name: 'Loading Dock' })).toBeVisible();
    await expectRealVideo(vp8);
    const peers = await peerReports(page);
    const vp8Peer = peers.find((report) => report.video?.codec === 'video/VP8');
    expect(vp8Peer, JSON.stringify(peers)).toBeDefined();
    expect(vp8Peer!.video!.framesDecoded).toBeGreaterThan(10);
    expect(vp8Peer!.audioInbound).toBe(false);

    const hevc = tileOf(page, h265.id);
    await hevc.scrollIntoViewIfNeeded();
    await expectPlayerState(hevc, 'unsupported_codec');
    await expect(hevc).toContainText('Unsupported video format');
    await expect(hevc).toContainText('set the camera stream to H.264');
    // No retry button and no retry loop: the gateway said 400 once and the player stopped there.
    await expect(playerIn(hevc).getByRole('button')).toHaveCount(0);
    await expect(hevc).toContainText('Error');
    const h265Session = traffic.sessions.find((session) => session.cameraId === h265.id)!;
    const h265Posts = traffic.posts.filter((post) => post.url.includes(`sid=${h265Session.sessionId}`));
    expect(h265Posts).toHaveLength(1);
    expect(h265Posts[0]!.status).toBe(400);
    await page.waitForTimeout(4_000);
    expect(traffic.sessions.filter((session) => session.cameraId === h265.id)).toHaveLength(1);
    // The VP8 tile next to it is not disturbed.
    expect(await playerIn(vp8).getAttribute('data-player-state')).toBe('live');
    expect(errors).toEqual([]);
  });

  test('the camera page starts live view only on request and stops it again', async ({ page }) => {
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    await signIn(page, 'operator', `/cameras/${lobby.id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Lobby Entrance' })).toBeVisible();
    // Nothing is requested until the viewer asks.
    await page.waitForTimeout(1_000);
    expect(traffic.sessions).toHaveLength(0);
    await expect(page.locator('video')).toHaveCount(0);

    await page.getByRole('button', { name: 'Start live view' }).click();
    await expectRealVideo(page);
    expect(traffic.sessions).toHaveLength(1);
    const sessionId = traffic.sessions[0]!.sessionId;

    await page.getByRole('button', { name: 'Stop live view' }).click();
    await expect(page.locator('video')).toHaveCount(0);
    await expect
      .poll(async () => (await viewerSessionIds()).includes(sessionId), { timeout: 10_000 })
      .toBe(false);
    await expect
      .poll(() => traffic.revoked.find((entry) => entry.sessionId === sessionId)?.status ?? null)
      .toBe(204);
    expect(errors).toEqual([]);
  });
});
