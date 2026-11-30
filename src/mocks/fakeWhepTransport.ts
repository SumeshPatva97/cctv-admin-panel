import {
  WhepError,
  type WhepMedia,
  type WhepTransport,
} from '@/features/live-monitoring/player/whepTransport';
import { cameras, simulationOf, streamSessions, type CameraRow } from './db/seeds/cameras';
import { onDbReset } from './db/store';

/**
 * Development/test stand-in for the media gateway (MediaMTX). MSW cannot serve WebRTC, so in
 * mock mode the player's transport is replaced by this one: it "plays" a canvas test pattern
 * and reproduces what a browser observes from the real gateway (cctv-api/docs/STREAMING.md §9):
 *
 * - unknown / expired / revoked / wrong-camera token → denied (HTTP 401) after a short pause
 * - camera disabled or deleted → "path is not configured" (offline)
 * - H.265 camera → "codecs not supported by client"
 * - camera that does not answer → "source has timed out" after a wait (offline)
 * - session expired or revoked, or camera dropped while watching → frames simply stop and the
 *   connection reports `disconnected` a few seconds later (it is never told why)
 *
 * This file is only reachable from `src/mocks/handlers/cameras.ts`, i.e. never from a
 * production bundle.
 */
const isTest = import.meta.env.MODE === 'test';

const TIMING = isTest
  ? { connectMs: 5, deniedPauseMs: 5, sourceTimeoutMs: 30, lostAfterMs: 60, frameMs: 20, stallAfterMs: 200 }
  : {
      connectMs: 500,
      deniedPauseMs: 1500,
      sourceTimeoutMs: 4000,
      lostAfterMs: 5000,
      frameMs: 100,
      stallAfterMs: 12_000,
    };

/** Observable state of the fake gateway, for tests. */
export const fakeGateway = {
  /** Connections currently open (a viewer is "watching"). */
  connections: new Set<{ cameraId: string; sessionId: string }>(),
  /** Every successful open since the last reset: `cameraId`s in order. */
  opened: [] as string[],
};

onDbReset(() => {
  fakeGateway.connections.clear();
  fakeGateway.opened = [];
});

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new WhepError('offline', 'aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new WhepError('offline', 'aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function hueOf(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

interface Pattern {
  stream: MediaStream;
  draw(frame: number): void;
  stop(): void;
}

/** A 640×360 moving test pattern labelled with the camera name. Clearly synthetic. */
function createPattern(camera: CameraRow): Pattern {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const canCapture = canvas !== null && typeof canvas.captureStream === 'function';
  let context: CanvasRenderingContext2D | null = null;
  if (canvas && canCapture) {
    canvas.width = 640;
    canvas.height = 360;
    context = canvas.getContext('2d');
  }
  if (!canvas || !canCapture || !context) {
    // No canvas capture here (jsdom): hand out an empty stream; frames are only counted.
    const stream =
      typeof MediaStream === 'function'
        ? new MediaStream()
        : ({
            getTracks: () => [],
            getAudioTracks: () => [],
            getVideoTracks: () => [],
          } as unknown as MediaStream);
    return { stream, draw: () => undefined, stop: () => undefined };
  }

  const ctx = context;
  const hue = hueOf(camera.id);
  const stream = canvas.captureStream(10);
  return {
    stream,
    draw(frame) {
      ctx.fillStyle = `hsl(${hue} 35% 16%)`;
      ctx.fillRect(0, 0, 640, 360);
      const bars = 8;
      for (let index = 0; index < bars; index++) {
        ctx.fillStyle = `hsl(${(hue + index * 45) % 360} 55% ${30 + (index % 2) * 8}%)`;
        ctx.fillRect(index * 80, 250, 80, 110);
      }
      // A sweeping bar so that motion (and a stall) is obvious.
      ctx.fillStyle = 'rgb(255 255 255 / 0.85)';
      ctx.fillRect((frame * 12) % 640, 0, 6, 250);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 28px system-ui, sans-serif';
      ctx.fillText(camera.name, 24, 52);
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillStyle = 'rgb(255 255 255 / 0.8)';
      ctx.fillText('MOCK TEST PATTERN — not a real camera', 24, 82);
      ctx.font = '20px ui-monospace, monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${new Date().toISOString().slice(11, 19)} UTC · frame ${frame}`, 24, 230);
    },
    stop() {
      for (const track of stream.getTracks()) track.stop();
    },
  };
}

function pathOf(whepUrl: string): string {
  try {
    return new URL(whepUrl).pathname.split('/').filter(Boolean)[0] ?? '';
  } catch {
    return '';
  }
}

export const fakeWhepTransport: WhepTransport = {
  async open(session, { signal }) {
    await wait(TIMING.connectMs, signal);

    // The gateway answers for unknown paths before it authenticates (STREAMING.md §12.4).
    const camera = cameras.find((row) => row.gatewayPath === pathOf(session.whepUrl));
    if (!camera || camera.status === 'DISABLED') throw new WhepError('offline', 'not_configured', 400);

    const row = streamSessions.find((candidate) => candidate.token === session.token);
    if (
      !row ||
      row.revokedAt !== null ||
      Date.parse(row.expiresAt) <= Date.now() ||
      row.cameraId !== camera.id
    ) {
      await wait(TIMING.deniedPauseMs, signal);
      throw new WhepError('denied', 'gateway_denied', 401);
    }

    const simulation = simulationOf(camera);
    if (simulation === 'gateway-down') throw new WhepError('offline', 'network');
    if (simulation === 'h265') throw new WhepError('unsupported_codec', 'codec', 400);
    if (
      camera.status === 'OFFLINE' ||
      simulation === 'timeout' ||
      simulation === 'unreachable' ||
      simulation === 'auth-failed' ||
      simulation === 'no-stream'
    ) {
      await wait(TIMING.sourceTimeoutMs, signal);
      throw new WhepError('offline', 'source_timeout', 400);
    }

    const pattern = createPattern(camera);
    const connection = { cameraId: camera.id, sessionId: row.id };
    const startedAt = Date.now();
    let frames = 0;
    let closed = false;
    let frozenAt: number | null = null;
    let lostListener: ((state: 'disconnected' | 'failed') => void) | null = null;
    let lostReported = false;

    /** What the real gateway does without telling the viewer: it just stops sending. */
    const cut = (): boolean => {
      const live = cameras.get(camera.id);
      const current = streamSessions.get(row.id);
      return (
        !live ||
        live.status === 'DISABLED' ||
        !current ||
        current.revokedAt !== null ||
        Date.parse(current.expiresAt) <= Date.now() ||
        (simulation === 'stalls' && Date.now() - startedAt > TIMING.stallAfterMs)
      );
    };

    const interval = setInterval(() => {
      if (closed) return;
      if (frozenAt === null && cut()) frozenAt = Date.now();
      if (frozenAt === null) {
        frames++;
        pattern.draw(frames);
      } else if (!lostReported && Date.now() - frozenAt >= TIMING.lostAfterMs) {
        lostReported = true;
        lostListener?.('disconnected');
      }
    }, TIMING.frameMs);
    pattern.draw(0);

    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(interval);
      signal.removeEventListener('abort', close);
      pattern.stop();
      lostListener = null;
      fakeGateway.connections.delete(connection);
    };
    signal.addEventListener('abort', close, { once: true });
    fakeGateway.connections.add(connection);
    fakeGateway.opened.push(camera.id);

    const media: WhepMedia = {
      stream: pattern.stream,
      framesDecoded: () => Promise.resolve(closed ? null : frames),
      onConnectionLost(listener) {
        lostListener = listener;
      },
      close,
    };
    return media;
  },
};
