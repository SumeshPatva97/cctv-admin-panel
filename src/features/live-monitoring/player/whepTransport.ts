import type { StreamSession } from '@/types/api';

/**
 * WHEP transport: one browser ↔ media-gateway playback connection (contract §8 "Playback",
 * cctv-api/docs/STREAMING.md §9). Framework-free; `WhepClient` drives it.
 *
 * Security: the stream token is sent only in the `Authorization` header of the WHEP `POST`.
 * It is never logged, never put in a URL and never copied into an error — `WhepError`
 * messages are fixed strings, and the gateway's own error text (which contains the camera's
 * gateway path) is only classified, never surfaced.
 */

export type WhepFailureKind =
  /** The gateway refused the token (`401`): expired, revoked, unknown or for another camera. */
  | 'denied'
  /** `400 codecs not supported by client`. */
  | 'unsupported_codec'
  /** Everything else: camera/source/gateway/network problems. */
  | 'offline';

export type WhepFailureReason =
  | 'gateway_denied'
  | 'codec'
  /** `400 source of path … has timed out` — the camera did not deliver video (takes ~10 s). */
  | 'source_timeout'
  /** `400`/`404 path … is not configured` — camera disabled/deleted or gateway not provisioned yet. */
  | 'not_configured'
  /** Any other non-2xx answer. */
  | 'gateway_error'
  /** `fetch` threw: gateway unreachable, CORS or TLS. */
  | 'network'
  /** No answer from the gateway within the request timeout. */
  | 'timeout'
  /** Local WebRTC failure (offer/answer could not be applied) or a malformed gateway answer. */
  | 'negotiation'
  /** The caller cancelled the attempt. */
  | 'aborted'
  /* Raised by the player after the connection was established: */
  | 'disconnected'
  | 'stalled'
  | 'no_frames';

const MESSAGES: Record<WhepFailureReason, string> = {
  gateway_denied: 'The media gateway refused the stream session',
  codec: 'The camera video codec is not supported by this browser',
  source_timeout: 'The camera did not deliver a video stream',
  not_configured: 'The camera stream is not available on the media gateway',
  gateway_error: 'The media gateway could not start the stream',
  network: 'The media gateway could not be reached',
  timeout: 'The media gateway did not answer in time',
  negotiation: 'The video connection could not be negotiated',
  aborted: 'Playback was cancelled',
  disconnected: 'The video connection was lost',
  stalled: 'The video stopped',
  no_frames: 'No video was received',
};

export class WhepError extends Error {
  readonly kind: WhepFailureKind;
  readonly reason: WhepFailureReason;
  /** HTTP status of the WHEP `POST`, when there was an answer. */
  readonly status: number | null;

  constructor(kind: WhepFailureKind, reason: WhepFailureReason, status: number | null = null) {
    super(MESSAGES[reason]);
    this.name = 'WhepError';
    this.kind = kind;
    this.reason = reason;
    this.status = status;
  }
}

export function isWhepError(error: unknown): error is WhepError {
  return error instanceof WhepError;
}

/** An established playback connection. */
export interface WhepMedia {
  /** Video-only remote stream. */
  stream: MediaStream;
  /** `framesDecoded` of the inbound video (WebRTC stats); `null` when unknown. */
  framesDecoded(): Promise<number | null>;
  /**
   * Called once when the peer connection reports `disconnected` or `failed`. A kicked viewer
   * only ever sees this ~5–7 s after frames stop (never `closed`).
   */
  onConnectionLost(listener: (state: 'disconnected' | 'failed') => void): void;
  /** Tear down: close the peer connection, stop tracks, best-effort `DELETE` of the WHEP resource. Idempotent. */
  close(): void;
}

export interface WhepOpenOptions {
  /** Aborting tears the attempt down, including a gateway session created by an in-flight `POST`. */
  signal: AbortSignal;
}

export interface WhepTransport {
  /** Negotiate playback for `session`. Rejects with `WhepError`. */
  open(session: StreamSession, options: WhepOpenOptions): Promise<WhepMedia>;
}

export interface WhepTransportConfig {
  /** Defaults to the browser `fetch` (gateway requests never carry cookies). */
  fetch?: typeof fetch;
  /** Defaults to `new RTCPeerConnection(config)`. */
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  /** Max wait for ICE gathering before the (non-trickle) offer is sent. */
  iceGatheringTimeoutMs?: number;
  /** The gateway itself answers within ~10 s when the camera does not respond. */
  requestTimeoutMs?: number;
}

function mediaSections(sdp: string): string[] {
  return sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith('m='))
    .map((line) => line.slice(2).split(' ')[0] ?? '');
}

/** True when the offer asks for exactly one video section and nothing else (never audio). */
export function isVideoOnlyOffer(sdp: string): boolean {
  const sections = mediaSections(sdp);
  return sections.length === 1 && sections[0] === 'video';
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete' || signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/** Classify a non-2xx WHEP answer (STREAMING.md §9.1). The gateway text is never kept. */
async function errorFromGateway(response: Response): Promise<WhepError> {
  if (response.status === 401) return new WhepError('denied', 'gateway_denied', 401);
  let text = '';
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && 'error' in body)
      text = String((body as { error: unknown }).error);
  } catch {
    /* not JSON: classified by status only */
  }
  if (/codecs? not supported/i.test(text))
    return new WhepError('unsupported_codec', 'codec', response.status);
  if (/timed out/i.test(text)) return new WhepError('offline', 'source_timeout', response.status);
  if (/not configured|not found/i.test(text) || response.status === 404) {
    return new WhepError('offline', 'not_configured', response.status);
  }
  return new WhepError('offline', 'gateway_error', response.status);
}

/** Resolve the WHEP resource URL; only a URL on the gateway's own origin is ever used. */
function resourceUrl(location: string | null, whepUrl: string): string | null {
  if (!location) return null;
  try {
    const url = new URL(location, whepUrl);
    return url.origin === new URL(whepUrl).origin ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The real transport: `RTCPeerConnection` + WHEP over `fetch`.
 * One recvonly video transceiver, no audio, one complete (non-trickle) offer.
 */
export function createWhepTransport(config: WhepTransportConfig = {}): WhepTransport {
  const {
    createPeerConnection = (rtcConfig) => new RTCPeerConnection(rtcConfig),
    iceGatheringTimeoutMs = 1500,
    requestTimeoutMs = 20_000,
  } = config;
  // The media gateway is not the API: no cookies, no CSRF, only the bearer stream token —
  // so these requests deliberately do not go through the API client.
  const doFetch: typeof fetch = (input, init) => (config.fetch ?? globalThis.fetch)(input, init);

  function deleteResource(url: string): void {
    // The URL is the capability (no Authorization needed). `keepalive` lets it finish while
    // the page unloads. Errors are ignored: the session may already be gone.
    void Promise.resolve()
      .then(() => doFetch(url, { method: 'DELETE', keepalive: true, credentials: 'omit', mode: 'cors' }))
      .catch(() => undefined);
  }

  return {
    async open(session, { signal }) {
      if (signal.aborted) throw new WhepError('offline', 'aborted');

      let pc: RTCPeerConnection;
      try {
        pc = createPeerConnection({ iceServers: session.iceServers as RTCIceServer[] });
      } catch {
        throw new WhepError('offline', 'negotiation');
      }

      let closed = false;
      let resource: string | null = null;
      let remoteStream: MediaStream | null = null;
      let lostListener: ((state: 'disconnected' | 'failed') => void) | null = null;
      let lostReported = false;

      const close = () => {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', close);
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        try {
          for (const receiver of pc.getReceivers()) receiver.track?.stop();
        } catch {
          /* already closed */
        }
        try {
          pc.close();
        } catch {
          /* already closed */
        }
        remoteStream = null;
        lostListener = null;
        if (resource) deleteResource(resource);
        resource = null;
      };
      signal.addEventListener('abort', close, { once: true });

      pc.ontrack = (event) => {
        if (event.track.kind !== 'video') {
          // We never ask for audio; if anything else arrives it is dropped immediately.
          event.track.stop();
          return;
        }
        remoteStream = event.streams[0] ?? new MediaStream([event.track]);
      };
      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (closed || lostReported || (state !== 'disconnected' && state !== 'failed')) return;
        lostReported = true;
        lostListener?.(state);
      };

      try {
        // Video ONLY: without an audio m-line the gateway sends no audio.
        pc.addTransceiver('video', { direction: 'recvonly' });
        await pc.setLocalDescription(await pc.createOffer());
        await waitForIceGathering(pc, iceGatheringTimeoutMs, signal);
        if (signal.aborted) throw new WhepError('offline', 'aborted');

        const offer = pc.localDescription?.sdp ?? '';
        if (!isVideoOnlyOffer(offer)) throw new WhepError('offline', 'negotiation');

        // The request is not tied to `signal`: if the caller gives up while it is in flight
        // the gateway may already have created the session, so the answer is still awaited
        // and its `Location` deleted below.
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), requestTimeoutMs);
        let response: Response;
        try {
          response = await doFetch(session.whepUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${session.token}` },
            body: offer,
            credentials: 'omit',
            mode: 'cors',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            signal: timeout.signal,
          });
        } catch {
          throw new WhepError('offline', timeout.signal.aborted ? 'timeout' : 'network');
        } finally {
          clearTimeout(timer);
        }

        if (!response.ok) throw await errorFromGateway(response);

        const location = resourceUrl(response.headers.get('Location'), session.whepUrl);
        if (closed) {
          // close() raced the POST: the gateway session exists, remove it.
          if (location) deleteResource(location);
          throw new WhepError('offline', 'aborted');
        }
        resource = location;

        const answer = await response.text();
        if (closed) throw new WhepError('offline', 'aborted');
        await pc.setRemoteDescription({ type: 'answer', sdp: answer });
        if (closed) throw new WhepError('offline', 'aborted');

        if (!remoteStream) {
          const tracks = pc
            .getReceivers()
            .map((receiver) => receiver.track)
            .filter((track): track is MediaStreamTrack => Boolean(track) && track.kind === 'video');
          if (tracks.length === 0) throw new WhepError('offline', 'negotiation');
          remoteStream = new MediaStream(tracks);
        }
        const stream: MediaStream = remoteStream;

        return {
          stream,
          async framesDecoded() {
            if (closed) return null;
            try {
              const stats = await pc.getStats();
              let frames: number | null = null;
              stats.forEach((report: { type?: string; kind?: string; framesDecoded?: number }) => {
                if (report.type === 'inbound-rtp' && report.kind === 'video') {
                  frames = Math.max(frames ?? 0, report.framesDecoded ?? 0);
                }
              });
              return frames;
            } catch {
              return null;
            }
          },
          onConnectionLost(listener) {
            lostListener = listener;
            const state = pc.connectionState;
            if (!closed && !lostReported && (state === 'disconnected' || state === 'failed')) {
              lostReported = true;
              listener(state);
            }
          },
          close,
        };
      } catch (error) {
        const aborted = signal.aborted;
        close();
        if (aborted) throw new WhepError('offline', 'aborted');
        throw isWhepError(error) ? error : new WhepError('offline', 'negotiation');
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Transport selection                                                  */
/* ------------------------------------------------------------------ */

let override: WhepTransport | null = null;
let defaultTransport: WhepTransport | null = null;

/**
 * Replace the transport used by every player. Only the development mock API calls this
 * (`src/mocks/handlers/cameras.ts` installs a canvas test-pattern transport, because MSW
 * cannot serve WebRTC); nothing in a production bundle does.
 */
export function setWhepTransportOverride(transport: WhepTransport | null): void {
  override = transport;
}

export function getWhepTransport(): WhepTransport {
  if (override) return override;
  defaultTransport ??= createWhepTransport();
  return defaultTransport;
}
