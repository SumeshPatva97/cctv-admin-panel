import type { StreamSession } from '@/types/api';
import { FrameMonitor, type VideoSink } from './frameMonitor';
import {
  WhepError,
  isWhepError,
  type WhepFailureKind,
  type WhepFailureReason,
  type WhepMedia,
  type WhepTransport,
} from './whepTransport';

/**
 * Live-view player for one camera, without any framework: it asks the API for a stream
 * session, plays it over WHEP, watches for stalled video, retries with back-off, renews the
 * session make-before-break before it expires and reacts to revocation.
 *
 * States (contract §8): loading, live, offline, permission denied, unsupported codec and
 * session expired — plus "gateway unavailable" (API 503), "camera disabled" (API 409) and a
 * generic "error" for other API failures. `idle` means stopped.
 *
 * The stream token only ever travels inside the `StreamSession` object handed to the
 * transport; it is not part of the snapshot, of any error, or of anything logged.
 */

export type PlayerStatus =
  | 'idle'
  | 'loading'
  | 'live'
  | 'offline'
  | 'permission_denied'
  | 'unsupported_codec'
  | 'session_expired'
  | 'gateway_unavailable'
  | 'camera_disabled'
  | 'error';

export type PlayerReason =
  | WhepFailureReason
  /** The API refused the stream session (403/404). */
  | 'forbidden'
  /** `stream.session_revoked` arrived for the session being watched. */
  | 'revoked'
  | 'expired'
  /** The session could not be renewed before it expired. */
  | 'renewal_failed'
  | 'rate_limited'
  | 'unauthenticated'
  | 'api_error';

export interface PlayerSnapshot {
  status: PlayerStatus;
  reason: PlayerReason | null;
  /** Which of the two video elements is on screen (they alternate on every renewal). */
  activeSlot: 0 | 1;
  /** Epoch ms of the next automatic retry, or `null` when none is scheduled. */
  retryAt: number | null;
  /** True while connecting again after the stream had been live. */
  reconnecting: boolean;
  /** Automatic retries since the stream was last stable. */
  attempt: number;
}

export interface WhepClientTimings {
  /** Delay before the first request, so tiles that mount and unmount at once never ask for a session. */
  startDelayMs: number;
  /** Renew this long before `expiresAt`. */
  renewLeadMs: number;
  /** Wait between renewal attempts while the old session is still valid. */
  renewRetryMs: number;
  /** No new frame for this long while live → the stream is considered stalled. */
  stallMs: number;
  /** Connected but no first frame within this time → the attempt failed. */
  firstFrameMs: number;
  /** How often frame progress is checked. */
  pollMs: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  /** After this many automatic retries the player waits for the user or a camera event. */
  maxAutoRetries: number;
  /** Live for this long → the retry counter starts over. */
  stableLiveMs: number;
}

export const DEFAULT_TIMINGS: WhepClientTimings = {
  startDelayMs: 150,
  renewLeadMs: 30_000,
  renewRetryMs: 8_000,
  stallMs: 8_000,
  firstFrameMs: 15_000,
  pollMs: 500,
  backoffBaseMs: 2_000,
  backoffCapMs: 30_000,
  maxAutoRetries: 6,
  stableLiveMs: 30_000,
};

export interface WhepClientOptions {
  /** `POST /cameras/:id/stream-session`. Rejections are classified by their HTTP `status`. */
  requestSession: () => Promise<StreamSession>;
  /** `DELETE /stream-sessions/:id` — called best-effort whenever a session is abandoned. */
  revokeSession: (sessionId: string) => Promise<unknown>;
  transport: WhepTransport;
  /** The two `<video>` elements (visible + standby for make-before-break renewal). */
  getVideo: (slot: 0 | 1) => VideoSink | null;
  timings?: Partial<WhepClientTimings>;
  now?: () => number;
  random?: () => number;
}

interface Attempt {
  session: StreamSession;
  expiresAtMs: number;
  slot: 0 | 1;
  abort: AbortController;
  media: WhepMedia | null;
  monitor: FrameMonitor | null;
  closed: boolean;
}

type Timer = ReturnType<typeof setTimeout> | null;

export const IDLE_SNAPSHOT: PlayerSnapshot = {
  status: 'idle',
  reason: null,
  activeSlot: 0,
  retryAt: null,
  reconnecting: false,
  attempt: 0,
};

function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function retryAfterMs(error: unknown): number {
  if (typeof error !== 'object' || error === null) return 0;
  const seconds = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : 0;
}

export class WhepClient {
  private readonly options: WhepClientOptions;
  private readonly timings: WhepClientTimings;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly listeners = new Set<() => void>();

  private snapshot: PlayerSnapshot = IDLE_SNAPSHOT;
  private running = false;
  /** Bumped whenever in-flight asynchronous work must be abandoned. */
  private generation = 0;
  private current: Attempt | null = null;
  private standby: Attempt | null = null;
  private attempts = 0;
  private everLive = false;
  private renewalFailed = false;

  private startTimer: Timer = null;
  private retryTimer: Timer = null;
  private renewTimer: Timer = null;
  private expiryTimer: Timer = null;
  private stableTimer: Timer = null;

  constructor(options: WhepClientOptions) {
    this.options = options;
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings };
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
  }

  /* ---------------------------- public API ---------------------------- */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  /** Begin playback (no-op when already running). Safe to call again after `stop()`. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation++;
    this.attempts = 0;
    this.everLive = false;
    this.renewalFailed = false;
    this.update({ status: 'loading', reason: null, retryAt: null, reconnecting: false });
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      void this.begin();
    }, this.timings.startDelayMs);
  }

  /**
   * Stop everything: cancel in-flight work, close the peer connection(s), release the video
   * elements, delete the WHEP resource and revoke the stream session (all best effort).
   */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.generation++;
    this.clearTimers();
    this.teardown(true);
    this.attempts = 0;
    this.update({ status: 'idle', reason: null, retryAt: null, reconnecting: false });
  }

  /** Start over with a fresh stream session (the "Try again" button). */
  retry(): void {
    if (!this.running) return;
    this.generation++;
    this.clearTimers();
    this.teardown(true);
    this.attempts = 0;
    this.update({ status: 'loading', reason: null, retryAt: null, reconnecting: false });
    void this.begin();
  }

  /**
   * Realtime `stream.session_revoked`: stop at once if it is the session being watched.
   * `reason` (the event's) decides what the viewer is told:
   * - `camera_disabled` → "Camera disabled" straight away, not "Access revoked" first;
   * - `signed_out` → this viewer signed out on ANOTHER device (the event only reaches devices
   *   that are still signed in) and the API could not tell which login session the stream
   *   belonged to, so it ended them all: ask for a new session instead of showing an error;
   * - anything else → access revoked, no retry.
   */
  notifySessionRevoked(sessionId: string, reason?: string): void {
    if (!this.running) return;
    if (this.standby?.session.sessionId === sessionId) {
      // The replacement was revoked before it took over; the old stream runs until it expires.
      this.closeAttempt(this.standby);
      this.standby = null;
      this.renewalFailed = true;
    }
    if (this.current?.session.sessionId === sessionId) {
      const standby = this.standby;
      this.generation++;
      this.clearTimers();
      this.closeAttempt(this.current);
      this.current = null;
      if (standby) {
        this.closeAttempt(standby);
        this.revoke(standby);
        this.standby = null;
      }
      if (reason === 'signed_out') this.retry();
      else if (reason === 'camera_disabled') this.fail('camera_disabled', null);
      else this.fail('permission_denied', 'revoked');
    }
  }

  /**
   * Realtime `camera.status_changed` / `camera.health_changed`: when the camera comes back
   * while the player is waiting in a failed state, try again immediately.
   */
  notifyCameraStatus(status: string): void {
    if (!this.running) return;
    const current = this.snapshot.status;
    const waiting =
      current === 'offline' ||
      current === 'gateway_unavailable' ||
      current === 'error' ||
      current === 'camera_disabled';
    if (!waiting) return;
    if (status === 'ONLINE' || (current === 'camera_disabled' && status !== 'DISABLED')) this.retry();
  }

  /* ---------------------------- state ---------------------------- */

  private update(patch: Partial<PlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, attempt: this.attempts };
    for (const listener of [...this.listeners]) listener();
  }

  /** A state the player does not leave on its own. */
  private fail(status: PlayerStatus, reason: PlayerReason | null): void {
    this.update({ status, reason, retryAt: null, reconnecting: false });
  }

  private clearTimers(): void {
    for (const timer of [
      this.startTimer,
      this.retryTimer,
      this.renewTimer,
      this.expiryTimer,
      this.stableTimer,
    ]) {
      if (timer !== null) clearTimeout(timer);
    }
    this.startTimer = this.retryTimer = this.renewTimer = this.expiryTimer = this.stableTimer = null;
  }

  private clearSessionTimers(): void {
    for (const timer of [this.renewTimer, this.expiryTimer, this.stableTimer]) {
      if (timer !== null) clearTimeout(timer);
    }
    this.renewTimer = this.expiryTimer = this.stableTimer = null;
  }

  /* ---------------------------- attempts ---------------------------- */

  private createAttempt(session: StreamSession, slot: 0 | 1): Attempt {
    return {
      session,
      expiresAtMs: Date.parse(session.expiresAt),
      slot,
      abort: new AbortController(),
      media: null,
      monitor: null,
      closed: false,
    };
  }

  private closeAttempt(attempt: Attempt): void {
    if (attempt.closed) return;
    attempt.closed = true;
    attempt.monitor?.stop();
    attempt.monitor = null;
    attempt.abort.abort();
    const media = attempt.media;
    attempt.media = null;
    if (media) {
      const video = this.options.getVideo(attempt.slot);
      if (video && video.srcObject === media.stream) video.srcObject = null;
      media.close();
    }
  }

  /** Best-effort `DELETE /stream-sessions/:id` (pointless once the session has expired). */
  private revoke(attempt: Pick<Attempt, 'session' | 'expiresAtMs'>): void {
    if (this.now() >= attempt.expiresAtMs) return;
    const { sessionId } = attempt.session;
    void Promise.resolve()
      .then(() => this.options.revokeSession(sessionId))
      .catch(() => undefined);
  }

  private teardown(revoke: boolean): void {
    for (const attempt of [this.current, this.standby]) {
      if (!attempt) continue;
      this.closeAttempt(attempt);
      if (revoke) this.revoke(attempt);
    }
    this.current = null;
    this.standby = null;
  }

  private async begin(): Promise<void> {
    const generation = this.generation;
    let session: StreamSession;
    try {
      session = await this.options.requestSession();
    } catch (error) {
      if (generation === this.generation) this.onSessionError(error);
      return;
    }
    const attempt = this.createAttempt(session, this.snapshot.activeSlot);
    if (generation !== this.generation) {
      // Stopped while the request was in flight: the session exists, so give it back.
      this.revoke(attempt);
      return;
    }
    if (!(attempt.expiresAtMs > this.now())) {
      this.fail('session_expired', 'expired');
      return;
    }
    this.current = attempt;
    this.renewalFailed = false;
    this.scheduleSessionTimers(attempt);
    await this.open(attempt);
  }

  private onSessionError(error: unknown): void {
    const status = httpStatus(error);
    if (status === 403 || status === 404) this.fail('permission_denied', 'forbidden');
    else if (status === 409) this.fail('camera_disabled', null);
    else if (status === 401) this.fail('error', 'unauthenticated');
    else if (status === 503) this.scheduleRetry('gateway_unavailable', null);
    else if (status === 429) this.scheduleRetry('error', 'rate_limited', retryAfterMs(error));
    else this.scheduleRetry('error', 'api_error');
  }

  private async open(attempt: Attempt): Promise<void> {
    let media: WhepMedia;
    try {
      media = await this.options.transport.open(attempt.session, { signal: attempt.abort.signal });
    } catch (error) {
      if (attempt.closed) return;
      const failure = isWhepError(error) ? error : new WhepError('offline', 'negotiation');
      this.onAttemptFailed(attempt, failure.kind, failure.reason);
      return;
    }
    if (attempt.closed) {
      media.close();
      return;
    }
    attempt.media = media;

    const video = this.options.getVideo(attempt.slot);
    if (!video) {
      this.onAttemptFailed(attempt, 'offline', 'negotiation');
      return;
    }
    // No audio anywhere: we never negotiate it, and anything that still shows up is dropped.
    for (const track of media.stream.getAudioTracks?.() ?? []) {
      track.stop();
      media.stream.removeTrack(track);
    }
    video.muted = true;
    video.srcObject = media.stream;
    try {
      const playing = video.play?.();
      if (playing && typeof playing.catch === 'function') playing.catch(() => undefined);
    } catch {
      /* autoplay is muted; a rejected play() is retried by the element itself */
    }

    attempt.monitor = new FrameMonitor({
      video,
      framesDecoded: () => media.framesDecoded(),
      onFirstFrame: () => this.onFirstFrame(attempt),
      onStall: (sawFrame) => this.onAttemptFailed(attempt, 'offline', sawFrame ? 'stalled' : 'no_frames'),
      stallMs: this.timings.stallMs,
      firstFrameMs: this.timings.firstFrameMs,
      pollMs: this.timings.pollMs,
      now: this.now,
    });
    attempt.monitor.start();
    media.onConnectionLost(() => this.onAttemptFailed(attempt, 'offline', 'disconnected'));
  }

  private onFirstFrame(attempt: Attempt): void {
    if (attempt.closed) return;
    if (attempt === this.standby) {
      this.swap(attempt);
      return;
    }
    if (attempt !== this.current) return;
    this.everLive = true;
    this.update({ status: 'live', reason: null, retryAt: null, reconnecting: false });
    this.armStableTimer();
  }

  private onAttemptFailed(attempt: Attempt, kind: WhepFailureKind, reason: WhepFailureReason): void {
    if (attempt.closed) return;
    const expired = this.now() >= attempt.expiresAtMs;

    if (attempt === this.standby) {
      this.closeAttempt(attempt);
      this.revoke(attempt);
      this.standby = null;
      this.onRenewalFailed();
      return;
    }
    this.closeAttempt(attempt);
    if (attempt !== this.current) return;
    this.revoke(attempt);
    this.current = null;
    this.clearSessionTimers();
    if (this.promoteStandby()) return;

    if (expired) {
      // The gateway closes viewers at `expiresAt`; this is that, not a camera problem.
      this.fail('session_expired', this.renewalFailed ? 'renewal_failed' : 'expired');
    } else if (kind === 'denied') {
      this.fail('permission_denied', 'gateway_denied');
    } else if (kind === 'unsupported_codec') {
      this.fail('unsupported_codec', 'codec');
    } else {
      this.scheduleRetry('offline', reason);
    }
  }

  /* ---------------------------- retry ---------------------------- */

  /** Capped exponential back-off with jitter (50–100 % of the step), then a fresh session. */
  private scheduleRetry(status: PlayerStatus, reason: PlayerReason | null, minDelayMs = 0): void {
    this.attempts++;
    if (this.attempts > this.timings.maxAutoRetries) {
      this.fail(status, reason);
      return;
    }
    const step = Math.min(this.timings.backoffCapMs, this.timings.backoffBaseMs * 2 ** (this.attempts - 1));
    const delay = Math.max(minDelayMs, Math.round(step * (0.5 + this.random() * 0.5)));
    const generation = this.generation;
    this.update({ status, reason, retryAt: this.now() + delay, reconnecting: false });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (generation !== this.generation) return;
      this.update({ status: 'loading', reason: null, retryAt: null, reconnecting: this.everLive });
      void this.begin();
    }, delay);
  }

  private armStableTimer(): void {
    if (this.stableTimer !== null) clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      this.attempts = 0;
    }, this.timings.stableLiveMs);
  }

  /* ---------------------------- expiry and renewal ---------------------------- */

  private scheduleSessionTimers(attempt: Attempt): void {
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    if (this.renewTimer !== null) clearTimeout(this.renewTimer);
    const remaining = Math.max(0, attempt.expiresAtMs - this.now());
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      this.onExpired(attempt);
    }, remaining);
    // Sessions shorter than the lead time are renewed half-way through.
    const renewIn =
      remaining > this.timings.renewLeadMs * 2 ? remaining - this.timings.renewLeadMs : remaining / 2;
    this.renewTimer = setTimeout(() => {
      this.renewTimer = null;
      void this.renew(attempt);
    }, renewIn);
  }

  private onExpired(attempt: Attempt): void {
    if (attempt !== this.current || attempt.closed) return;
    // The gateway closes the viewer at this instant; say so now instead of waiting for ICE.
    this.closeAttempt(attempt);
    this.current = null;
    this.clearSessionTimers();
    if (this.promoteStandby()) return;
    this.fail('session_expired', this.renewalFailed ? 'renewal_failed' : 'expired');
  }

  /**
   * Make-before-break: get a new stream session, connect it on the standby video element and
   * swap only once it has a decoded frame.
   */
  private async renew(attempt: Attempt): Promise<void> {
    if (!this.running || this.current !== attempt || this.standby || this.snapshot.status !== 'live') return;
    const generation = this.generation;
    let session: StreamSession;
    try {
      session = await this.options.requestSession();
    } catch (error) {
      if (generation !== this.generation || this.current !== attempt) return;
      const status = httpStatus(error);
      if (status === 403 || status === 404) {
        // Access was withdrawn: stop now rather than play out the remaining seconds.
        this.generation++;
        this.clearTimers();
        this.teardown(true);
        this.fail('permission_denied', 'forbidden');
      } else {
        this.onRenewalFailed();
      }
      return;
    }
    const standby = this.createAttempt(session, attempt.slot === 0 ? 1 : 0);
    if (generation !== this.generation || this.current !== attempt) {
      this.revoke(standby);
      return;
    }
    if (!(standby.expiresAtMs > this.now())) {
      this.onRenewalFailed();
      return;
    }
    this.standby = standby;
    await this.open(standby);
  }

  /** Keep the old stream; try again while there is time, otherwise let it run out. */
  private onRenewalFailed(): void {
    this.renewalFailed = true;
    const attempt = this.current;
    if (!attempt) return;
    if (attempt.expiresAtMs - this.now() <= this.timings.renewRetryMs) return;
    if (this.renewTimer !== null) clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => {
      this.renewTimer = null;
      void this.renew(attempt);
    }, this.timings.renewRetryMs);
  }

  /** The new connection has a frame: show it, then tear the old one down. */
  private swap(next: Attempt): void {
    const previous = this.current;
    this.standby = null;
    this.current = next;
    this.renewalFailed = false;
    this.scheduleSessionTimers(next);
    this.everLive = true;
    this.update({ status: 'live', reason: null, retryAt: null, reconnecting: false, activeSlot: next.slot });
    if (previous) {
      this.closeAttempt(previous);
      this.revoke(previous);
    }
  }

  /** The old stream ended while its replacement is still connecting: carry on with that one. */
  private promoteStandby(): boolean {
    const next = this.standby;
    if (!next || next.closed) return false;
    this.standby = null;
    this.current = next;
    this.scheduleSessionTimers(next);
    this.update({
      status: 'loading',
      reason: null,
      retryAt: null,
      reconnecting: true,
      activeSlot: next.slot,
    });
    return true;
  }
}
