import {
  test as base,
  expect,
  request,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type ConsoleMessage,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';
import {
  API_BASE,
  API_ORIGIN,
  CAMERA_PREFIX,
  FAKE_CAMERA,
  GATEWAY_ORIGIN,
  SEED_PASSWORD,
  SEED_USERS,
  WEB_ORIGIN,
  cameraName,
  stackStatus,
  type SeedRole,
} from './lab';

// ───────────────────────── API session (arrange + verify) ─────────────────────────

export interface CameraRecord {
  id: string;
  name: string;
  siteId: string;
  site: { id: string; name: string };
  status: string;
  lastHealthStatus: string | null;
  canViewLive: boolean;
  canManage: boolean;
  connection?: { host: string; port: number; transport: string; hasCredentials: boolean };
}

export interface ListPage<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/**
 * A session with the real API outside the browser, behaving like the web client: cookies, the
 * CSRF header on every mutation and the app's `Origin`.
 */
export class ApiSession {
  private csrf: string | null = null;

  private constructor(readonly context: APIRequestContext) {}

  static async as(role: SeedRole): Promise<ApiSession> {
    const context = await request.newContext({
      baseURL: API_ORIGIN,
      extraHTTPHeaders: { Origin: WEB_ORIGIN },
    });
    const session = new ApiSession(context);
    const response = await session.raw('POST', '/auth/login', {
      email: SEED_USERS[role],
      password: SEED_PASSWORD,
    });
    if (response.status() !== 200) throw new Error(`API login of ${role} → ${response.status()}`);
    return session;
  }

  private async csrfToken(): Promise<string> {
    if (!this.csrf) {
      const response = await this.context.get('/api/v1/auth/csrf');
      this.csrf = ((await response.json()) as { data: { csrfToken: string } }).data.csrfToken;
    }
    return this.csrf;
  }

  /** The raw response, whatever its status. */
  async raw(
    method: Method,
    path: string,
    body?: unknown,
    query?: Record<string, string | number>,
  ): Promise<APIResponse> {
    return this.context.fetch(`/api/v1${path}`, {
      method,
      params: query,
      headers: method === 'GET' ? {} : { 'X-CSRF-Token': await this.csrfToken() },
      data: body,
    });
  }

  private async data<T>(
    method: Method,
    path: string,
    body?: unknown,
    query?: Record<string, string | number>,
  ): Promise<T> {
    const response = await this.raw(method, path, body, query);
    if (!response.ok()) throw new Error(`${method} ${path} → ${response.status()} ${await response.text()}`);
    if (response.status() === 204) return undefined as T;
    return ((await response.json()) as { data: T }).data;
  }

  get = <T>(path: string, query?: Record<string, string | number>) =>
    this.data<T>('GET', path, undefined, query);
  post = <T = void>(path: string, body?: unknown) => this.data<T>('POST', path, body);
  patch = <T = void>(path: string, body?: unknown) => this.data<T>('PATCH', path, body);
  put = <T = void>(path: string, body?: unknown) => this.data<T>('PUT', path, body);
  delete = (path: string) => this.data<void>('DELETE', path);

  async list<T>(path: string, query?: Record<string, string | number>): Promise<ListPage<T>> {
    const response = await this.raw('GET', path, undefined, query);
    if (!response.ok()) throw new Error(`GET ${path} → ${response.status()} ${await response.text()}`);
    return (await response.json()) as ListPage<T>;
  }

  async siteId(name: string): Promise<string> {
    const sites = await this.get<{ id: string; name: string }[]>('/sites', { pageSize: 100 });
    const site = sites.find((candidate) => candidate.name === name);
    if (!site) throw new Error(`seed site "${name}" not found`);
    return site.id;
  }

  /** The seeded demo camera with this name (`cctv-api/src/seed/cameras.seed.ts`). */
  async seededCamera(name: string): Promise<CameraRecord> {
    const cameras = (await this.list<CameraRecord>('/cameras', { q: name, pageSize: 100 })).data;
    const camera = cameras.find((candidate) => candidate.name === name);
    if (!camera) throw new Error(`seed camera "${name}" not found — run the API seed (start-stack.ps1 does)`);
    return camera;
  }

  /** Registers a camera on the fake RTSP camera (`/h264`, `/vp8`, `/h265`…). */
  async registerCamera(label: string, site: string, rtspPath: string): Promise<CameraRecord> {
    return this.post<CameraRecord>('/cameras', {
      name: cameraName(label),
      siteId: await this.siteId(site),
      location: 'camera-real suite',
      host: FAKE_CAMERA.host,
      port: FAKE_CAMERA.port,
      rtspPath,
      username: FAKE_CAMERA.username,
      password: FAKE_CAMERA.password,
    });
  }

  async waitForStatus(
    cameraId: string,
    statuses: readonly string[],
    timeoutMs = 45_000,
  ): Promise<CameraRecord> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const camera = await this.get<CameraRecord>(`/cameras/${cameraId}`);
      if (statuses.includes(camera.status)) return camera;
      if (Date.now() > deadline) {
        throw new Error(`camera ${camera.name} is ${camera.status}; wanted ${statuses.join('/')}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /** Deletes every camera this suite (any run of it) registered. */
  async removeSuiteCameras(): Promise<void> {
    for (;;) {
      const stale = (await this.list<CameraRecord>('/cameras', { q: CAMERA_PREFIX, pageSize: 100 })).data;
      if (stale.length === 0) return;
      for (const camera of stale) await this.raw('DELETE', `/cameras/${camera.id}`);
    }
  }

  async dispose(): Promise<void> {
    await this.context.dispose();
  }
}

// ───────────────────────── browser helpers ─────────────────────────

/** Signs a browser context in through the API (the same cookies the login form sets), then opens `path`. */
export async function signIn(page: Page, role: SeedRole, path = '/'): Promise<void> {
  const csrf = await page.request.get(`${API_BASE}/auth/csrf`);
  const token = ((await csrf.json()) as { data: { csrfToken: string } }).data.csrfToken;
  const response = await page.request.post(`${API_BASE}/auth/login`, {
    headers: { Origin: WEB_ORIGIN, 'X-CSRF-Token': token },
    data: { email: SEED_USERS[role], password: SEED_PASSWORD },
  });
  expect(response.status(), `API login of ${role}`).toBe(200);
  await page.goto(path);
}

/**
 * Console errors and uncaught exceptions of a page. Failed-resource lines are ignored: every
 * refused request (a 404 for an out-of-scope camera, a 400 from the gateway for an offline
 * camera…) produces one, and the tests assert on those answers directly.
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

export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(
    page
      .getByRole('region', { name: /^Notifications/ })
      .getByRole('listitem')
      .filter({ hasText: text })
      .first(),
  ).toBeVisible();
}

/** Chooses an option of one of the app's select boxes (a Radix combobox). */
export async function choose(page: Page, combobox: Locator, option: string | RegExp): Promise<void> {
  await combobox.click();
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click();
}

// ───────────────────────── what the browser really plays ─────────────────────────

/**
 * Installed before any page script: remembers every `RTCPeerConnection` the page creates, so a
 * test can ask the browser itself what was negotiated and decoded. The application is not
 * changed by it (the constructor is wrapped, not replaced).
 */
export async function observePeerConnections(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    const created: RTCPeerConnection[] = [];
    (window as unknown as { __peerConnections: RTCPeerConnection[] }).__peerConnections = created;
    window.RTCPeerConnection = new Proxy(Native, {
      construct(target, args: ConstructorParameters<typeof RTCPeerConnection>) {
        const connection = new target(...args);
        created.push(connection);
        return connection;
      },
    });
  });
}

export interface PeerReport {
  connectionState: string;
  /** `kind:direction` of every transceiver, e.g. `video:recvonly`. */
  transceivers: string[];
  /** m-lines of the offer the browser sent and of the answer it got (`video`, `audio`…). */
  offered: string[];
  answered: string[];
  video: { codec: string | null; framesDecoded: number; frameWidth: number | null } | null;
  /** True when ANY inbound audio RTP stream exists. */
  audioInbound: boolean;
}

/** One report per peer connection the page has created so far (closed ones included). */
export function peerReports(page: Page): Promise<PeerReport[]> {
  return page.evaluate(async () => {
    const connections =
      (window as unknown as { __peerConnections?: RTCPeerConnection[] }).__peerConnections ?? [];
    const sections = (sdp: string | undefined) =>
      (sdp ?? '')
        .split(/\r?\n/)
        .filter((line) => line.startsWith('m='))
        .map((line) => line.slice(2).split(' ')[0] ?? '');
    const reports: PeerReport[] = [];
    for (const connection of connections) {
      const report: PeerReport = {
        connectionState: connection.connectionState,
        transceivers: connection
          .getTransceivers()
          .map((transceiver) => `${transceiver.receiver.track.kind}:${transceiver.direction}`),
        offered: sections(connection.localDescription?.sdp),
        answered: sections(connection.remoteDescription?.sdp),
        video: null,
        audioInbound: false,
      };
      if (connection.connectionState !== 'closed') {
        const stats = await connection.getStats();
        const byId = new Map<string, Record<string, unknown>>();
        stats.forEach((entry: Record<string, unknown>) => byId.set(String(entry.id), entry));
        for (const entry of byId.values()) {
          if (entry.type !== 'inbound-rtp') continue;
          if (entry.kind === 'audio') report.audioInbound = true;
          if (entry.kind === 'video') {
            const codec = byId.get(String(entry.codecId));
            report.video = {
              codec: codec ? String(codec.mimeType) : null,
              framesDecoded: Number(entry.framesDecoded ?? 0),
              frameWidth: typeof entry.frameWidth === 'number' ? entry.frameWidth : null,
            };
          }
        }
      }
      reports.push(report);
    }
    return reports;
  });
}

/** The monitoring tile (or focused view) of one camera. */
export function tileOf(page: Page, cameraId: string): Locator {
  return page.locator(`[data-camera-id="${cameraId}"]`);
}

/** The player inside `scope` (a tile, or the live-view card of the camera page). */
export const playerIn = (scope: Locator | Page): Locator => scope.locator('[data-player-state]');

export function playerState(scope: Locator | Page): Promise<string | null> {
  return playerIn(scope).getAttribute('data-player-state');
}

export async function expectPlayerState(
  scope: Locator | Page,
  state: string | RegExp,
  timeoutMs = 30_000,
): Promise<void> {
  await expect(playerIn(scope)).toHaveAttribute('data-player-state', state, { timeout: timeoutMs });
}

export interface VideoReport {
  /** The element on screen (the player keeps a second, hidden one for session renewal). */
  shown: boolean;
  videoWidth: number;
  videoHeight: number;
  /** `getVideoPlaybackQuality().totalVideoFrames`: frames the element has presented or dropped. */
  totalVideoFrames: number;
  currentTime: number;
  paused: boolean;
  muted: boolean;
  hasControls: boolean;
  audioTracks: number;
  videoTracks: number;
}

/** State of the two `<video>` elements of the player inside `scope`. */
export function videoReports(scope: Locator | Page): Promise<VideoReport[]> {
  return playerIn(scope).evaluate((player) =>
    [...player.querySelectorAll('video')].map((video) => {
      const stream = video.srcObject instanceof MediaStream ? video.srcObject : null;
      return {
        shown: video.getAttribute('aria-hidden') !== 'true',
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        totalVideoFrames: video.getVideoPlaybackQuality().totalVideoFrames,
        currentTime: video.currentTime,
        paused: video.paused,
        muted: video.muted,
        hasControls: video.controls,
        audioTracks: stream ? stream.getAudioTracks().length : 0,
        videoTracks: stream ? stream.getVideoTracks().length : 0,
      };
    }),
  );
}

export async function shownVideo(scope: Locator | Page): Promise<VideoReport | null> {
  return (await videoReports(scope)).find((video) => video.shown) ?? null;
}

/** Frames the visible element presents in `ms`, counted by `requestVideoFrameCallback`. */
export function presentedFrames(scope: Locator | Page, ms = 1_500): Promise<number> {
  return playerIn(scope).evaluate(
    (player, duration) =>
      new Promise<number>((resolve) => {
        const video = [...player.querySelectorAll('video')].find(
          (candidate) => candidate.getAttribute('aria-hidden') !== 'true',
        );
        if (!video) {
          resolve(0);
          return;
        }
        let frames = 0;
        const onFrame = () => {
          frames += 1;
          video.requestVideoFrameCallback(onFrame);
        };
        video.requestVideoFrameCallback(onFrame);
        setTimeout(() => resolve(frames), duration);
      }),
    ms,
  );
}

export interface LiveEvidence {
  videoWidth: number;
  videoHeight: number;
  totalVideoFramesBefore: number;
  totalVideoFramesAfter: number;
  presentedFramesIn1500ms: number;
}

/**
 * The tile is live with REAL decoded video: the state says "live", the visible element has a
 * picture size, the browser's presented-frame counter rises and frame callbacks keep firing.
 */
export async function expectRealVideo(scope: Locator | Page, timeoutMs = 30_000): Promise<LiveEvidence> {
  await expectPlayerState(scope, 'live', timeoutMs);
  const before = await shownVideo(scope);
  expect(before, 'a visible <video> element').not.toBeNull();
  expect(before!.videoWidth).toBeGreaterThan(0);
  expect(before!.videoHeight).toBeGreaterThan(0);
  const presented = await presentedFrames(scope, 1_500);
  const after = await shownVideo(scope);
  // The fake camera sends 15 frames per second: 1.5 s is ~22 frames.
  expect(presented, 'frames presented in 1.5 s (requestVideoFrameCallback)').toBeGreaterThan(8);
  expect(after!.totalVideoFrames, 'getVideoPlaybackQuality().totalVideoFrames advanced').toBeGreaterThan(
    before!.totalVideoFrames + 8,
  );
  expect(await playerState(scope)).toBe('live');
  return {
    videoWidth: after!.videoWidth,
    videoHeight: after!.videoHeight,
    totalVideoFramesBefore: before!.totalVideoFrames,
    totalVideoFramesAfter: after!.totalVideoFrames,
    presentedFramesIn1500ms: presented,
  };
}

// ───────────────────────── network recorder ─────────────────────────

export interface WhepTraffic {
  /** WHEP `POST`s to the gateway: the SDP offer's m-lines, whether a bearer token was sent, the status. */
  posts: { url: string; offered: string[]; bearer: boolean; status: number | null }[];
  /** `DELETE`s of WHEP resources (the browser ending a gateway session). */
  deletes: { url: string; status: number | null }[];
  /** Stream sessions the API issued to this page (ids and expiry only — never the token). */
  sessions: { sessionId: string; cameraId: string; expiresAt: string; issuedAt: number }[];
  /** `DELETE /stream-sessions/:id` calls the page made, with their status. */
  revoked: { sessionId: string; status: number | null }[];
}

/** Fills in the status once the response is there (never, when the page goes away first). */
function settle(outgoing: Request, entry: { status: number | null }): void {
  outgoing
    .response()
    .then((response) => {
      entry.status = response?.status() ?? null;
    })
    .catch(() => undefined);
}

/** Records the page's traffic with the gateway and its stream-session calls to the API. */
export function recordWhep(page: Page): WhepTraffic {
  const traffic: WhepTraffic = { posts: [], deletes: [], sessions: [], revoked: [] };
  page.on('request', (outgoing) => {
    const url = outgoing.url();
    if (url.startsWith(GATEWAY_ORIGIN) && outgoing.method() === 'POST') {
      const offer = outgoing.postData() ?? '';
      const entry = {
        url,
        offered: offer
          .split(/\r?\n/)
          .filter((line) => line.startsWith('m='))
          .map((line) => line.slice(2).split(' ')[0] ?? ''),
        bearer: /^Bearer \S+$/.test(outgoing.headers().authorization ?? ''),
        status: null as number | null,
      };
      traffic.posts.push(entry);
      settle(outgoing, entry);
    }
    if (url.startsWith(GATEWAY_ORIGIN) && outgoing.method() === 'DELETE') {
      const entry = { url, status: null as number | null };
      traffic.deletes.push(entry);
      settle(outgoing, entry);
    }
    const revoked = /\/api\/v1\/stream-sessions\/([0-9a-f-]{36})$/.exec(url);
    if (revoked && outgoing.method() === 'DELETE') {
      const entry = { sessionId: revoked[1]!, status: null as number | null };
      traffic.revoked.push(entry);
      settle(outgoing, entry);
    }
  });
  page.on('response', (response) => {
    if (!/\/api\/v1\/cameras\/[0-9a-f-]{36}\/stream-session$/.test(response.url())) return;
    if (response.status() !== 201) return;
    void response
      .json()
      .then((body: { data: { sessionId: string; cameraId: string; expiresAt: string } }) => {
        traffic.sessions.push({
          sessionId: body.data.sessionId,
          cameraId: body.data.cameraId,
          expiresAt: body.data.expiresAt,
          issuedAt: Date.now(),
        });
      })
      .catch(() => undefined);
  });
  return traffic;
}

// ───────────────────────── fixtures ─────────────────────────

interface Fixtures {
  /** Skips the test unless the real stack is up. */
  requireStack: void;
  /** Super-admin API session for arranging data and checking what the server stored. */
  api: ApiSession;
  /** Opens a second, independent browser context (own cookies): another person, another device. */
  secondBrowser: () => Promise<{ context: BrowserContext; page: Page }>;
}

export const test = base.extend<Fixtures>({
  requireStack: [
    // Playwright requires the destructuring pattern even when a fixture depends on nothing.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, testInfo) => {
      const stack = stackStatus();
      testInfo.skip(!stack.up, stack.reason);
      await use();
      // What a test measured (annotations of type "evidence") goes to the run's output.
      for (const note of testInfo.annotations) {
        if (note.type === 'evidence') console.log(`    evidence — ${note.description ?? ''}`);
      }
    },
    { auto: true },
  ],
  context: async ({ context }, use) => {
    await observePeerConnections(context);
    await use(context);
  },
  api: async ({ requireStack }, use) => {
    void requireStack; // named so that the skip is decided before the API is asked for anything
    const session = await ApiSession.as('superadmin');
    await use(session);
    await session.dispose();
  },
  secondBrowser: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN });
      await observePeerConnections(context);
      contexts.push(context);
      return { context, page: await context.newPage() };
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };
