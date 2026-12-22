import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamSession } from '@/types/api';
import type { VideoSink } from './frameMonitor';
import { WhepClient, type PlayerSnapshot } from './WhepClient';
import { WhepError, createWhepTransport, isVideoOnlyOffer } from './whepTransport';

/* ------------------------------------------------------------------ */
/* Fakes                                                               */
/* ------------------------------------------------------------------ */

const WHEP_URL = 'https://gateway.test/cam_0123456789abcdef0123456789abcdef/whep';
const GATEWAY_PATH = 'cam_0123456789abcdef0123456789abcdef';
const TTL_MS = 300_000;

const log: string[] = [];

class FakeStream {
  getTracks = () => [];
  getAudioTracks = () => [];
  removeTrack = vi.fn();
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];

  readonly index: number;
  readonly config: RTCConfiguration;
  readonly transceivers: { kind: string; init: RTCRtpTransceiverInit | undefined }[] = [];
  readonly stream = new FakeStream();
  readonly track = { kind: 'video', stop: vi.fn() };
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  iceGatheringState = 'complete';
  connectionState = 'new';
  ontrack: ((event: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  closed = false;
  /** While true, every stats read reports more decoded frames (video is flowing). */
  flowing = false;
  frames = 0;

  constructor(config: RTCConfiguration) {
    this.config = config;
    this.index = FakePeerConnection.instances.length;
    FakePeerConnection.instances.push(this);
  }

  addTransceiver(kind: string, init?: RTCRtpTransceiverInit) {
    this.transceivers.push({ kind, init });
  }
  createOffer() {
    const sections = this.transceivers.map(
      (transceiver) => `m=${transceiver.kind} 9 UDP/TLS/RTP/SAVPF 96\r\na=${transceiver.init?.direction}\r\n`,
    );
    return Promise.resolve({ type: 'offer', sdp: `v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n${sections.join('')}` });
  }
  setLocalDescription(description: { type: string; sdp: string }) {
    this.localDescription = description;
    return Promise.resolve();
  }
  setRemoteDescription(description: { type: string; sdp: string }) {
    this.remoteDescription = description;
    this.connectionState = 'connected';
    this.ontrack?.({ track: this.track, streams: [this.stream] });
    return Promise.resolve();
  }
  getReceivers() {
    return [{ track: this.track }];
  }
  getStats() {
    if (this.flowing) this.frames += 5;
    return Promise.resolve(
      new Map([['inbound', { type: 'inbound-rtp', kind: 'video', framesDecoded: this.frames }]]),
    );
  }
  addEventListener() {}
  removeEventListener() {}
  close() {
    this.closed = true;
    this.connectionState = 'closed';
    log.push(`pc${this.index}.close`);
  }

  /** Test helper: what the browser reports ~5–7 s after a kick. */
  lose(state: 'disconnected' | 'failed') {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

function fakeVideo(): VideoSink & { play: ReturnType<typeof vi.fn> } {
  return { srcObject: null, muted: false, play: vi.fn(() => Promise.resolve()) };
}

let sessionCounter = 0;
function makeSession(ttlMs = TTL_MS): StreamSession {
  const n = ++sessionCounter;
  return {
    sessionId: `session-${n}`,
    cameraId: 'camera-1',
    protocol: 'WHEP',
    whepUrl: WHEP_URL,
    token: `SECRET-STREAM-TOKEN-${n}`,
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    iceServers: [],
  };
}

function answer(n: number): Response {
  return new Response('v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n', {
    status: 201,
    headers: { 'Content-Type': 'application/sdp', Location: `/${GATEWAY_PATH}/whep/resource-${n}` },
  });
}

function gatewayError(status: number, error: string): Response {
  return new Response(JSON.stringify({ status: 'error', error }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`HTTP ${status}`);
  }
}

interface Harness {
  client: WhepClient;
  videos: [ReturnType<typeof fakeVideo>, ReturnType<typeof fakeVideo>];
  requestSession: ReturnType<typeof vi.fn<() => Promise<StreamSession>>>;
  revokeSession: ReturnType<typeof vi.fn<(sessionId: string) => Promise<void>>>;
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  states: PlayerSnapshot[];
  posts: () => { url: string; init: RequestInit }[];
  deletes: () => { url: string; init: RequestInit }[];
  status: () => string;
}

function setup(options: { now?: () => number } = {}): Harness {
  const videos: Harness['videos'] = [fakeVideo(), fakeVideo()];
  const requestSession = vi.fn<() => Promise<StreamSession>>(() => Promise.resolve(makeSession()));
  const revokeSession = vi.fn<(sessionId: string) => Promise<void>>(() => Promise.resolve());
  let posted = 0;
  const fetchMock = vi.fn<typeof fetch>((_input, init) => {
    if (init?.method === 'DELETE') {
      log.push('DELETE');
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return Promise.resolve(answer(++posted));
  });
  const client = new WhepClient({
    requestSession,
    revokeSession,
    transport: createWhepTransport({
      fetch: fetchMock,
      createPeerConnection: (config) => new FakePeerConnection(config) as unknown as RTCPeerConnection,
    }),
    getVideo: (slot) => videos[slot],
    random: () => 1, // no jitter: delays are exactly the back-off step
    now: options.now,
  });
  const states: PlayerSnapshot[] = [];
  client.subscribe(() => {
    const snapshot = client.getSnapshot();
    const previous = states[states.length - 1];
    if (previous && previous.activeSlot !== snapshot.activeSlot) log.push('swap');
    states.push(snapshot);
  });
  const calls = (method: string) =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method === method)
      .map(([input, init]) => ({ url: String(input), init: init! }));
  return {
    client,
    videos,
    requestSession,
    revokeSession,
    fetchMock,
    states,
    posts: () => calls('POST'),
    deletes: () => calls('DELETE'),
    status: () => client.getSnapshot().status,
  };
}

const pcs = () => FakePeerConnection.instances;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Start and wait until the first connection is live. */
async function startLive(harness: Harness) {
  harness.client.start();
  await advance(150);
  pcs()[pcs().length - 1]!.flowing = true;
  await advance(500);
  expect(harness.status()).toBe('live');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-30T08:00:00.000Z'));
  FakePeerConnection.instances = [];
  log.length = 0;
  sessionCounter = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */
/* Negotiation                                                          */
/* ------------------------------------------------------------------ */

describe('WHEP negotiation', () => {
  it('offers exactly one recvonly video transceiver and no audio', async () => {
    const harness = setup();
    await startLive(harness);

    const pc = pcs()[0]!;
    expect(pc.transceivers).toEqual([{ kind: 'video', init: { direction: 'recvonly' } }]);
    const { init } = harness.posts()[0]!;
    const offer = String(init.body);
    expect(isVideoOnlyOffer(offer)).toBe(true);
    expect(offer.match(/^m=/gm)).toHaveLength(1);
    expect(offer).toContain('a=recvonly');
    expect(offer).not.toContain('m=audio');
    expect(pc.remoteDescription?.type).toBe('answer');
  });

  it('refuses to send an offer that contains audio', async () => {
    const transport = createWhepTransport({
      fetch: vi.fn<typeof fetch>(),
      createPeerConnection: (config) => {
        const pc = new FakePeerConnection(config);
        pc.addTransceiver('audio', { direction: 'recvonly' });
        return pc as unknown as RTCPeerConnection;
      },
    });
    await expect(
      transport.open(makeSession(), { signal: new AbortController().signal }),
    ).rejects.toMatchObject({
      reason: 'negotiation',
    });
    expect(pcs()[0]!.closed).toBe(true);
  });

  it('posts the SDP with the bearer token in the Authorization header and nowhere else', async () => {
    const harness = setup();
    await startLive(harness);

    const [{ url, init }] = harness.posts() as [{ url: string; init: RequestInit }];
    expect(url).toBe(WHEP_URL);
    expect(url).not.toContain('SECRET');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/sdp',
      Authorization: 'Bearer SECRET-STREAM-TOKEN-1',
    });
    expect(String(init.body)).not.toContain('SECRET');
    // The gateway is not the API: no cookies travel with the request.
    expect(init.credentials).toBe('omit');
  });

  it('plays the remote stream muted and reports live only once a frame is decoded', async () => {
    const harness = setup();
    harness.client.start();
    expect(harness.status()).toBe('loading');
    await advance(150);

    const pc = pcs()[0]!;
    expect(harness.videos[0].srcObject).toBe(pc.stream);
    expect(harness.videos[0].muted).toBe(true);
    // Connected, but nothing decoded yet: still loading (never a silent "live").
    await advance(2000);
    expect(harness.status()).toBe('loading');

    pc.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');
    expect(harness.client.getSnapshot().activeSlot).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Outcome → state                                                      */
/* ------------------------------------------------------------------ */

describe('state mapping', () => {
  it.each([
    [403, 'permission_denied', 'forbidden'],
    [404, 'permission_denied', 'forbidden'],
    [409, 'camera_disabled', null],
  ] as const)('API %i on stream-session → %s, without retrying', async (status, expected, reason) => {
    const harness = setup();
    harness.requestSession.mockRejectedValue(new HttpError(status));
    harness.client.start();
    await advance(150);

    expect(harness.client.getSnapshot()).toMatchObject({ status: expected, reason, retryAt: null });
    expect(harness.posts()).toHaveLength(0);
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
  });

  it('API 503 → gateway unavailable, retried with back-off', async () => {
    const harness = setup();
    harness.requestSession.mockRejectedValueOnce(new HttpError(503));
    harness.client.start();
    await advance(150);

    expect(harness.client.getSnapshot()).toMatchObject({ status: 'gateway_unavailable', attempt: 1 });
    expect(harness.client.getSnapshot().retryAt).toBe(Date.now() + 2000);
    await advance(2000);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
    pcs()[0]!.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');
  });

  it('API 429 → waits at least Retry-After before asking again', async () => {
    const harness = setup();
    harness.requestSession.mockRejectedValueOnce(new HttpError(429, 12));
    harness.client.start();
    await advance(150);

    expect(harness.client.getSnapshot()).toMatchObject({ status: 'error', reason: 'rate_limited' });
    await advance(11_900);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    await advance(200);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });

  it('other API failures → error, retried', async () => {
    const harness = setup();
    harness.requestSession.mockRejectedValueOnce(new HttpError(500));
    harness.client.start();
    await advance(150);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'error', reason: 'api_error' });
    await advance(2000);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });

  it('WHEP 401 before expiresAt → permission denied, and it stops retrying', async () => {
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(gatewayError(401, 'authentication error'));
    harness.client.start();
    await advance(150);

    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'permission_denied',
      reason: 'gateway_denied',
      retryAt: null,
    });
    expect(pcs()[0]!.closed).toBe(true);
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    expect(harness.posts()).toHaveLength(1);
  });

  it('WHEP 401 after expiresAt → session expired', async () => {
    // The client clock is moved past expiresAt while the gateway is still holding its answer
    // (it pauses before refusing), without letting the client's own expiry timer fire first.
    let skew = 0;
    const harness = setup({ now: () => Date.now() + skew });
    let respond!: (response: Response) => void;
    harness.fetchMock.mockImplementationOnce(() => new Promise((resolve) => (respond = resolve)));
    harness.client.start();
    await advance(150);
    expect(harness.status()).toBe('loading');

    skew = TTL_MS + 1000;
    respond(gatewayError(401, 'authentication error'));
    await advance(0);

    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'session_expired',
      reason: 'expired',
      retryAt: null,
    });
    expect(pcs()[0]!.closed).toBe(true);
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
  });

  it('a session that is already expired when it arrives is never sent to the gateway', async () => {
    const harness = setup();
    harness.requestSession.mockResolvedValue(makeSession(-1000));
    harness.client.start();
    await advance(150);
    expect(harness.status()).toBe('session_expired');
    expect(harness.posts()).toHaveLength(0);
  });

  it('WHEP 400 "codecs not supported by client" → unsupported codec, no retry', async () => {
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(gatewayError(400, 'codecs not supported by client'));
    harness.client.start();
    await advance(150);

    expect(harness.client.getSnapshot()).toMatchObject({ status: 'unsupported_codec', retryAt: null });
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, `source of path '${GATEWAY_PATH}' has timed out`, 'source_timeout'],
    [400, `path '${GATEWAY_PATH}' is not configured`, 'not_configured'],
    [404, 'not found', 'not_configured'],
    [400, 'SetRemoteDescription called with no ice-ufrag', 'gateway_error'],
  ] as const)('WHEP %i "%s" → offline (%s)', async (status, text, reason) => {
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(gatewayError(status, text));
    harness.client.start();
    await advance(150);

    const snapshot = harness.client.getSnapshot();
    expect(snapshot).toMatchObject({ status: 'offline', reason });
    expect(snapshot.retryAt).not.toBeNull();
    expect(pcs()[0]!.closed).toBe(true);
  });

  it('a gateway that cannot be reached (fetch throws) → offline', async () => {
    const harness = setup();
    harness.fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    harness.client.start();
    await advance(150);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', reason: 'network' });
  });

  it('a gateway that never answers → offline after the 20 s request timeout', async () => {
    const harness = setup();
    harness.fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    harness.client.start();
    await advance(150);
    await advance(19_000);
    expect(harness.status()).toBe('loading');
    await advance(1000);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', reason: 'timeout' });
  });

  it('connected but no frame within the first-frame window → offline (no video), then retried', async () => {
    const harness = setup();
    harness.client.start();
    await advance(150);
    await advance(15_000);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', reason: 'no_frames' });
    expect(pcs()[0]!.closed).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Teardown and races                                                   */
/* ------------------------------------------------------------------ */

describe('teardown', () => {
  it('stop() deletes the WHEP resource, closes the peer connection, releases the stream and revokes the session', async () => {
    const harness = setup();
    await startLive(harness);
    const pc = pcs()[0]!;

    harness.client.stop();
    await advance(0);

    expect(harness.status()).toBe('idle');
    expect(pc.closed).toBe(true);
    expect(pc.track.stop).toHaveBeenCalled();
    expect(pc.ontrack).toBeNull();
    expect(pc.onconnectionstatechange).toBeNull();
    expect(harness.videos[0].srcObject).toBeNull();
    const [{ url, init }] = harness.deletes() as [{ url: string; init: RequestInit }];
    // Location is path-absolute: resolved against the gateway origin of whepUrl.
    expect(url).toBe(`https://gateway.test/${GATEWAY_PATH}/whep/resource-1`);
    expect(init.keepalive).toBe(true);
    expect(init.headers).toBeUndefined();
    expect(harness.revokeSession).toHaveBeenCalledWith('session-1');

    // Nothing keeps running afterwards.
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    expect(pcs()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never deletes a Location on another origin', async () => {
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(
      new Response('v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n', {
        status: 201,
        headers: { Location: 'https://elsewhere.test/steal' },
      }),
    );
    await startLive(harness);
    harness.client.stop();
    await advance(0);
    expect(harness.deletes()).toHaveLength(0);
  });

  it('mount/unmount in the same tick never asks for a stream session', async () => {
    const harness = setup();
    harness.client.start();
    harness.client.stop();
    await advance(10_000);

    expect(harness.requestSession).not.toHaveBeenCalled();
    expect(pcs()).toHaveLength(0);
    expect(harness.status()).toBe('idle');
  });

  it('stop() while the stream session is being issued gives the session back', async () => {
    const harness = setup();
    let resolve!: (session: StreamSession) => void;
    harness.requestSession.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    harness.client.start();
    await advance(150);
    harness.client.stop();

    resolve(makeSession());
    await advance(0);

    expect(harness.revokeSession).toHaveBeenCalledWith('session-1');
    expect(pcs()).toHaveLength(0);
    expect(harness.posts()).toHaveLength(0);
    expect(harness.status()).toBe('idle');
  });

  it('stop() while the WHEP POST is in flight still removes the gateway session it created', async () => {
    const harness = setup();
    let resolve!: (response: Response) => void;
    harness.fetchMock.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    harness.client.start();
    await advance(150);
    const pc = pcs()[0]!;
    expect(pc.closed).toBe(false);

    harness.client.stop();
    expect(pc.closed).toBe(true);
    expect(harness.deletes()).toHaveLength(0);

    resolve(answer(1));
    await advance(0);

    expect(harness.deletes().map((call) => call.url)).toEqual([
      `https://gateway.test/${GATEWAY_PATH}/whep/resource-1`,
    ]);
    expect(pc.remoteDescription).toBeNull();
    expect(harness.videos[0].srcObject).toBeNull();
    expect(harness.status()).toBe('idle');
    expect(harness.revokeSession).toHaveBeenCalledWith('session-1');
  });

  it('start → stop → start again leaves exactly one connection', async () => {
    const harness = setup();
    await startLive(harness);
    harness.client.stop();
    await startLive(harness);

    expect(pcs()).toHaveLength(2);
    expect(pcs()[0]!.closed).toBe(true);
    expect(pcs()[1]!.closed).toBe(false);
    expect(harness.revokeSession).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------------ */
/* Stall detection and retry                                            */
/* ------------------------------------------------------------------ */

describe('stall detection', () => {
  it('leaves "live" when frames stop for ~8 s and retries with a fresh session', async () => {
    const harness = setup();
    await startLive(harness);
    const first = pcs()[0]!;

    first.flowing = false; // kicked: frames just stop, nothing else is signalled yet
    await advance(7000);
    expect(harness.status()).toBe('live');
    await advance(1500);

    expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', reason: 'stalled', attempt: 1 });
    expect(first.closed).toBe(true);
    expect(harness.deletes()).toHaveLength(1);
    expect(harness.revokeSession).toHaveBeenCalledWith('session-1');

    // Back-off step 1 = 2 s, then a brand-new stream session and peer connection.
    const retryAt = harness.client.getSnapshot().retryAt!;
    await advance(retryAt - Date.now() - 1);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'loading', reconnecting: true });
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
    expect(pcs()).toHaveLength(2);
    expect(harness.posts()[1]!.init.headers).toMatchObject({ Authorization: 'Bearer SECRET-STREAM-TOKEN-2' });

    pcs()[1]!.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');
  });

  it('treats connectionState "disconnected" and "failed" the same way', async () => {
    for (const state of ['disconnected', 'failed'] as const) {
      FakePeerConnection.instances = [];
      const harness = setup();
      await startLive(harness);
      pcs()[0]!.lose(state);

      expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', reason: 'disconnected' });
      expect(pcs()[0]!.closed).toBe(true);
      harness.client.stop();
    }
  });

  it('backs off exponentially up to the cap, then waits for the user', async () => {
    const harness = setup();
    harness.fetchMock.mockImplementation((_input, init) =>
      Promise.resolve(
        init?.method === 'DELETE' ? new Response(null) : gatewayError(400, 'source of path has timed out'),
      ),
    );
    harness.client.start();
    await advance(150);

    const delays: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt++) {
      const snapshot = harness.client.getSnapshot();
      expect(snapshot).toMatchObject({ status: 'offline', attempt });
      delays.push(snapshot.retryAt! - Date.now());
      await advance(snapshot.retryAt! - Date.now());
    }
    expect(delays).toEqual([2000, 4000, 8000, 16_000, 30_000, 30_000]);

    // The seventh failure is final until someone (or a camera event) asks again.
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'offline', retryAt: null });
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(7);

    harness.client.retry();
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(8);
  });

  it('adds jitter: the delay is between 50 % and 100 % of the step', async () => {
    const videos = [fakeVideo(), fakeVideo()] as const;
    const client = new WhepClient({
      requestSession: () => Promise.reject(new HttpError(503)),
      revokeSession: () => Promise.resolve(),
      transport: { open: () => Promise.reject(new WhepError('offline', 'network')) },
      getVideo: (slot) => videos[slot],
      random: () => 0,
    });
    client.start();
    await advance(150);
    expect(client.getSnapshot().retryAt! - Date.now()).toBe(1000);
    client.stop();
  });

  it('retries immediately when the camera comes back online while the tile shows offline', async () => {
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(gatewayError(400, 'source of path has timed out'));
    harness.client.start();
    await advance(150);
    expect(harness.status()).toBe('offline');

    harness.client.notifyCameraStatus('OFFLINE');
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);

    harness.client.notifyCameraStatus('ONLINE');
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
    pcs()[1]!.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');

    // …and a status event never disturbs a stream that is playing.
    harness.client.notifyCameraStatus('ONLINE');
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });

  it('a disabled camera is retried only when its status changes', async () => {
    const harness = setup();
    harness.requestSession.mockRejectedValueOnce(new HttpError(409));
    harness.client.start();
    await advance(150);
    expect(harness.status()).toBe('camera_disabled');

    harness.client.notifyCameraStatus('DISABLED');
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    harness.client.notifyCameraStatus('PENDING');
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });
});

/* ------------------------------------------------------------------ */
/* Renewal                                                              */
/* ------------------------------------------------------------------ */

describe('session renewal (make-before-break)', () => {
  it('connects the new session in the background and swaps only after it has a decoded frame', async () => {
    const harness = setup();
    await startLive(harness);
    const [oldPc] = pcs() as [FakePeerConnection];

    // ~30 s before expiresAt a second stream session is requested.
    await advance(TTL_MS - 30_000 - 500 - 1);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    await advance(1);
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(2);

    const newPc = pcs()[1]!;
    expect(harness.posts()[1]!.init.headers).toMatchObject({ Authorization: 'Bearer SECRET-STREAM-TOKEN-2' });
    // The new connection is attached to the standby element; the old one keeps playing.
    expect(harness.videos[1].srcObject).toBe(newPc.stream);
    expect(harness.videos[0].srcObject).toBe(oldPc.stream);
    await advance(3000);
    expect(oldPc.closed).toBe(false);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'live', activeSlot: 0 });
    expect(harness.deletes()).toHaveLength(0);

    log.length = 0;
    newPc.flowing = true;
    await advance(500);

    // Displayed stream swapped first, old connection torn down after.
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'live', activeSlot: 1 });
    expect(log.slice(0, 3)).toEqual(['swap', 'pc0.close', 'DELETE']);
    expect(oldPc.closed).toBe(true);
    expect(newPc.closed).toBe(false);
    expect(harness.videos[0].srcObject).toBeNull();
    expect(harness.deletes().map((call) => call.url)).toEqual([
      `https://gateway.test/${GATEWAY_PATH}/whep/resource-1`,
    ]);
    expect(harness.revokeSession).toHaveBeenCalledWith('session-1');
    // The viewer never left "live".
    expect(
      harness.states.every((snapshot) => snapshot.status === 'live' || snapshot.status === 'loading'),
    ).toBe(true);

    // The renewed session is itself renewed ~30 s before it expires.
    await advance(TTL_MS - 30_000);
    await advance(0);
    expect(harness.requestSession).toHaveBeenCalledTimes(3);
  });

  it('shows permission denied when renewal is refused with 403/404', async () => {
    for (const status of [403, 404]) {
      FakePeerConnection.instances = [];
      const harness = setup();
      await startLive(harness);
      harness.requestSession.mockRejectedValueOnce(new HttpError(status));
      await advance(TTL_MS - 30_000);

      expect(harness.client.getSnapshot()).toMatchObject({
        status: 'permission_denied',
        reason: 'forbidden',
        retryAt: null,
      });
      expect(pcs()[0]!.closed).toBe(true);
      await advance(600_000);
      expect(harness.requestSession).toHaveBeenCalledTimes(2);
    }
  });

  it('keeps the old stream when renewal fails for another reason, then shows session expired with retry', async () => {
    const harness = setup();
    await startLive(harness);
    harness.requestSession.mockRejectedValue(new HttpError(500));

    await advance(TTL_MS - 30_000);
    // Still watching the old session; renewal is attempted again while there is time.
    expect(harness.status()).toBe('live');
    expect(pcs()[0]!.closed).toBe(false);
    await advance(20_000);
    expect(harness.status()).toBe('live');
    expect(harness.requestSession.mock.calls.length).toBeGreaterThan(2);

    await advance(10_000);
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'session_expired',
      reason: 'renewal_failed',
      retryAt: null,
    });
    expect(pcs()[0]!.closed).toBe(true);
    const requests = harness.requestSession.mock.calls.length;
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(requests);

    // The retry button starts over with a fresh session.
    harness.requestSession.mockImplementation(() => Promise.resolve(makeSession()));
    harness.client.retry();
    await advance(0);
    pcs()[pcs().length - 1]!.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');
  });

  it('keeps the old stream when the new connection cannot be established', async () => {
    const harness = setup();
    await startLive(harness);
    harness.fetchMock.mockImplementation((_input, init) =>
      Promise.resolve(
        init?.method === 'DELETE' ? new Response(null) : gatewayError(400, 'source of path has timed out'),
      ),
    );
    await advance(TTL_MS - 30_000);

    expect(harness.status()).toBe('live');
    expect(pcs()[0]!.closed).toBe(false);
    expect(pcs()[1]!.closed).toBe(true);
    // The unused replacement session is given back.
    expect(harness.revokeSession).toHaveBeenCalledWith('session-2');
    expect(harness.client.getSnapshot().activeSlot).toBe(0);
  });

  it('carries on with the replacement when the old stream ends while it is still connecting', async () => {
    const harness = setup();
    await startLive(harness);
    await advance(TTL_MS - 30_000);
    const [oldPc, newPc] = pcs() as [FakePeerConnection, FakePeerConnection];

    oldPc.lose('disconnected');
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'loading',
      reconnecting: true,
      activeSlot: 1,
    });
    expect(oldPc.closed).toBe(true);

    newPc.flowing = true;
    await advance(500);
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'live', activeSlot: 1 });
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });
});

/* ------------------------------------------------------------------ */
/* Revocation                                                           */
/* ------------------------------------------------------------------ */

describe('revocation', () => {
  it('stops immediately when the active session is revoked, and does not retry', async () => {
    const harness = setup();
    await startLive(harness);

    harness.client.notifySessionRevoked('some-other-session');
    expect(harness.status()).toBe('live');

    harness.client.notifySessionRevoked('session-1');
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'permission_denied',
      reason: 'revoked',
      retryAt: null,
    });
    expect(pcs()[0]!.closed).toBe(true);
    expect(harness.videos[0].srcObject).toBeNull();
    // Already revoked on the server: no pointless revoke call.
    expect(harness.revokeSession).not.toHaveBeenCalled();

    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says "camera disabled" at once when that is why the session was revoked', async () => {
    const harness = setup();
    await startLive(harness);

    harness.client.notifySessionRevoked('session-1', 'camera_disabled');
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'camera_disabled', retryAt: null });
    expect(pcs()[0]!.closed).toBe(true);
    await advance(600_000);
    expect(harness.requestSession).toHaveBeenCalledTimes(1);

    // Enabled again: the player asks for a new session by itself.
    harness.client.notifyCameraStatus('PENDING');
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
  });

  it('asks for a new session when the old one ended because of a sign-out on another device', async () => {
    const harness = setup();
    await startLive(harness);

    harness.client.notifySessionRevoked('session-1', 'signed_out');
    expect(harness.status()).toBe('loading');
    expect(pcs()[0]!.closed).toBe(true);
    // Already revoked on the server: no revoke call, one new session request.
    expect(harness.revokeSession).not.toHaveBeenCalled();
    expect(harness.requestSession).toHaveBeenCalledTimes(2);
    await advance(0);
    pcs()[1]!.flowing = true;
    await advance(500);
    expect(harness.status()).toBe('live');
  });

  it('ignores the revocation of a session it has already replaced', async () => {
    const harness = setup();
    await startLive(harness);
    await advance(TTL_MS - 30_000);
    pcs()[1]!.flowing = true;
    await advance(500);
    expect(harness.client.getSnapshot().activeSlot).toBe(1);

    harness.client.notifySessionRevoked('session-1');
    expect(harness.status()).toBe('live');
  });
});

/* ------------------------------------------------------------------ */
/* Token hygiene                                                        */
/* ------------------------------------------------------------------ */

describe('token hygiene', () => {
  it('never puts the token or the gateway path in an error, a snapshot or the console', async () => {
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const responses: (() => Promise<Response>)[] = [
      () => Promise.resolve(gatewayError(401, 'authentication error')),
      () => Promise.resolve(gatewayError(400, 'codecs not supported by client')),
      () => Promise.resolve(gatewayError(400, `source of path '${GATEWAY_PATH}' has timed out`)),
      () => Promise.resolve(gatewayError(400, `path '${GATEWAY_PATH}' is not configured`)),
      () => Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 })),
      () => Promise.reject(new TypeError(`Failed to fetch ${WHEP_URL} with Bearer SECRET-STREAM-TOKEN`)),
    ];

    for (const respond of responses) {
      const transport = createWhepTransport({
        fetch: vi.fn<typeof fetch>(respond),
        createPeerConnection: (config) => new FakePeerConnection(config) as unknown as RTCPeerConnection,
      });
      const session = makeSession();
      const error: unknown = await transport.open(session, { signal: new AbortController().signal }).then(
        () => null,
        (reason: unknown) => reason,
      );

      expect(error).toBeInstanceOf(WhepError);
      const text = `${(error as Error).message} ${(error as Error).stack} ${JSON.stringify(error)}`;
      expect(text).not.toContain('SECRET');
      expect(text).not.toContain(session.token);
      expect(text).not.toContain(GATEWAY_PATH);
      expect(text).not.toContain('gateway.test');
    }

    // The same through the whole player, for every state it passes through.
    const harness = setup();
    harness.fetchMock.mockResolvedValueOnce(gatewayError(401, 'authentication error'));
    harness.client.start();
    await advance(150);
    harness.client.retry();
    await advance(0);
    pcs()[pcs().length - 1]!.flowing = true;
    await advance(500);
    harness.client.stop();
    expect(JSON.stringify(harness.states)).not.toContain('SECRET');

    for (const spy of consoles) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET');
    }
  });
});
