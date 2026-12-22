import {
  ApiSession,
  expect,
  expectRealVideo,
  playerIn,
  recordWhep,
  signIn,
  test,
  tileOf,
  trackErrors,
  type CameraRecord,
} from './support/fixtures';
import { gatewayViewers, restartApi } from './support/lab';

/**
 * Session renewal, make-before-break. The API is restarted with a 30 s stream-session lifetime
 * (the shortest it accepts), so the player has to renew every 15 s: a new stream session, a
 * second peer connection on the hidden video element, a swap once that one has a frame, and
 * only then the old gateway session and stream session are given back.
 */

const SHORT_TTL_SECONDS = 30;
const NORMAL_TTL_SECONDS = 300;

interface Sample {
  at: number;
  state: string;
  /** Index (0 or 1) of the video element on screen, -1 when none is. */
  slot: number;
  /** `totalVideoFrames` of the element on screen. */
  frames: number;
  width: number;
}

test.describe('session renewal with a short lifetime', () => {
  let lobby: CameraRecord;

  test.beforeAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    test.setTimeout(180_000);
    await restartApi(SHORT_TTL_SECONDS);
    const api = await ApiSession.as('superadmin');
    await api.removeSuiteCameras();
    lobby = await api.waitForStatus((await api.seededCamera('Lobby Entrance')).id, ['ONLINE'], 60_000);
    await api.dispose();
  });

  test.afterAll(async () => {
    if (process.env.CAMERA_REAL_STACK !== 'up') return;
    test.setTimeout(180_000);
    await restartApi(NORMAL_TTL_SECONDS);
  });

  test('the player renews before expiry without a visible gap and gives the old session back', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    const traffic = recordWhep(page);
    // One tile per page, and the lobby camera is the first of the operator's cameras by name:
    // nothing else on the page asks for sessions.
    await signIn(page, 'operator', '/live-monitoring?layout=1');
    const tile = tileOf(page, lobby.id);
    await expect(tile).toBeVisible();
    await expect(page.locator('[data-camera-id]')).toHaveCount(1);
    await expectRealVideo(tile);
    const sessionsOf = () => traffic.sessions.filter((session) => session.cameraId === lobby.id);
    const first = sessionsOf().at(-1)!;
    // The short lifetime is in effect.
    const lifetimeMs = Date.parse(first.expiresAt) - first.issuedAt;
    expect(lifetimeMs).toBeGreaterThan(25_000);
    expect(lifetimeMs).toBeLessThan(31_000);
    const baseline = sessionsOf().length;

    // Sample what is on screen five times a second while two renewals happen.
    await playerIn(tile).evaluate((player) => {
      const samples: Sample[] = [];
      (window as unknown as { __samples: Sample[] }).__samples = samples;
      setInterval(() => {
        const videos = [...player.querySelectorAll('video')];
        const slot = videos.findIndex((video) => video.getAttribute('aria-hidden') !== 'true');
        const shown = slot === -1 ? null : videos[slot]!;
        samples.push({
          at: Date.now(),
          state: player.getAttribute('data-player-state') ?? '',
          slot,
          frames: shown ? shown.getVideoPlaybackQuality().totalVideoFrames : -1,
          width: shown ? shown.videoWidth : 0,
        });
      }, 200);
    });

    await expect
      .poll(() => sessionsOf().length, { timeout: 60_000, intervals: [500] })
      .toBeGreaterThanOrEqual(baseline + 2);
    // Let the second swap complete and the old session be given back.
    await expect
      .poll(() => traffic.revoked.filter((entry) => entry.status === 204).length, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(2_000);
    const samples = await page.evaluate(() => (window as unknown as { __samples: Sample[] }).__samples);
    const sessions = sessionsOf().slice(baseline - 1);
    expect(sessions.length).toBeGreaterThanOrEqual(3);

    // 1. Renewed in time: each new session was requested while the previous one was still valid
    //    (about half-way through a 30 s session), never after it had expired.
    for (let index = 1; index < sessions.length; index += 1) {
      const previous = sessions[index - 1]!;
      const renewedAfterMs = sessions[index]!.issuedAt - previous.issuedAt;
      expect(renewedAfterMs).toBeGreaterThan(10_000);
      expect(sessions[index]!.issuedAt).toBeLessThan(Date.parse(previous.expiresAt) - 5_000);
    }

    // 2. No visible gap: the tile said "live" in every sample, a picture was on screen in every
    //    sample, the element on screen changed at each renewal, and the picture never stood still
    //    for more than a second (15 fps stream, sampled every 200 ms).
    expect(samples.length).toBeGreaterThan(100);
    expect([...new Set(samples.map((sample) => sample.state))]).toEqual(['live']);
    expect(samples.every((sample) => sample.slot !== -1 && sample.width > 0)).toBe(true);
    let swaps = 0;
    let longestStillMs = 0;
    let lastProgressAt = samples[0]!.at;
    for (let index = 1; index < samples.length; index += 1) {
      const sample = samples[index]!;
      const previous = samples[index - 1]!;
      if (sample.slot !== previous.slot) {
        swaps += 1;
        // The element that takes over already has decoded frames when it appears.
        expect(sample.frames).toBeGreaterThan(0);
        lastProgressAt = sample.at;
      } else if (sample.frames > previous.frames) {
        lastProgressAt = sample.at;
      }
      longestStillMs = Math.max(longestStillMs, sample.at - lastProgressAt);
    }
    expect(swaps).toBeGreaterThanOrEqual(2);
    expect(longestStillMs).toBeLessThan(1_000);

    // 3. Break AFTER make: every replaced session was given back — its WHEP resource deleted at
    //    the gateway and the stream session revoked at the API (204) — and the gateway is
    //    left with exactly one viewer for this page: the newest session.
    const replaced = sessions.slice(0, -1).map((session) => session.sessionId);
    const current = sessionsOf().at(-1)!.sessionId;
    for (const sessionId of replaced.slice(0, 2)) {
      expect(traffic.revoked.find((entry) => entry.sessionId === sessionId)?.status).toBe(204);
    }
    // (404 when the gateway had already dropped the viewer because its peer connection closed.)
    const deleted = traffic.deletes.filter((entry) => entry.status === 200 || entry.status === 404);
    expect(deleted.length).toBeGreaterThanOrEqual(2);
    const viewers = (await gatewayViewers()).map((viewer) => new URLSearchParams(viewer.query).get('sid'));
    expect(viewers.filter((sid) => sid === current)).toHaveLength(1);
    expect(viewers.filter((sid) => sid !== null && replaced.includes(sid))).toEqual([]);
    // Every WHEP negotiation of the run was accepted, each with a video-only offer.
    expect(traffic.posts.length).toBeGreaterThanOrEqual(3);
    expect(traffic.posts.every((post) => post.status === 201 && post.offered.join() === 'video')).toBe(true);

    test.info().annotations.push({
      type: 'evidence',
      description:
        `${sessions.length} sessions, ${swaps} swaps, ${samples.length} samples all "live", ` +
        `longest time without a new frame ${longestStillMs} ms, renewals after ` +
        sessions
          .slice(1)
          .map((session, index) => `${session.issuedAt - sessions[index]!.issuedAt} ms`)
          .join(', '),
    });
    await expectRealVideo(tile);
    expect(errors).toEqual([]);
  });
});
