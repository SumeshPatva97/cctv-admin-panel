import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import {
  AlertTriangle,
  Ban,
  CirclePause,
  Clock,
  Loader2,
  Radio,
  RefreshCw,
  ServerOff,
  ShieldAlert,
  VideoOff,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { useRealtimeEvent } from '@/hooks/useRealtimeEvent';
import { cn } from '@/lib/cn';
import type { CameraStatus } from '@/types/api';
import { streamApi } from '../api';
import { playerCopy } from './playerCopy';
import { IDLE_SNAPSHOT, WhepClient, type PlayerSnapshot, type PlayerStatus } from './WhepClient';
import { getWhepTransport } from './whepTransport';

/**
 * Relay between React and the `WhepClient` of the current activation. The component keeps
 * one of these for its whole life; a client exists only while the player is active.
 */
class PlayerBinding {
  private client: WhepClient | null = null;
  private snapshot: PlayerSnapshot = IDLE_SNAPSHOT;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  private publish(snapshot: PlayerSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of [...this.listeners]) listener();
  }

  /** Follow `client` until the returned function is called. */
  bind(client: WhepClient): () => void {
    this.client = client;
    const unsubscribe = client.subscribe(() => this.publish(client.getSnapshot()));
    this.publish(client.getSnapshot());
    return () => {
      unsubscribe();
      if (this.client === client) this.client = null;
      this.publish(IDLE_SNAPSHOT);
    };
  }

  retry(): void {
    this.client?.retry();
  }

  notifySessionRevoked(sessionId: string, reason?: string): void {
    this.client?.notifySessionRevoked(sessionId, reason);
  }

  notifyCameraStatus(status: string): void {
    this.client?.notifyCameraStatus(status);
  }
}

const STATE_ICON: Record<PlayerStatus, ReactNode> = {
  idle: <CirclePause />,
  loading: <Loader2 className="animate-spin" />,
  live: <Radio />,
  offline: <WifiOff />,
  permission_denied: <ShieldAlert />,
  unsupported_codec: <VideoOff />,
  session_expired: <Clock />,
  gateway_unavailable: <ServerOff />,
  camera_disabled: <Ban />,
  error: <AlertTriangle />,
};

/**
 * One of the two stacked video elements (visible + standby for make-before-break renewal).
 * Muted, no controls, no picture-in-picture: there is nothing to hear and nothing to unmute.
 */
function Screen({
  ref,
  shown,
  fit,
  cameraName,
}: {
  ref: Ref<HTMLVideoElement>;
  shown: boolean;
  fit: 'cover' | 'contain';
  cameraName: string;
}) {
  return (
    <video
      ref={ref}
      muted
      autoPlay
      playsInline
      disablePictureInPicture
      disableRemotePlayback
      controls={false}
      controlsList="nodownload noplaybackrate noremoteplayback"
      tabIndex={-1}
      aria-label={`Live video from ${cameraName}`}
      aria-hidden={!shown}
      // There is no audio to hear; this only makes sure the element can never be unmuted.
      onVolumeChange={(event) => {
        if (!event.currentTarget.muted) event.currentTarget.muted = true;
      }}
      onContextMenu={(event) => event.preventDefault()}
      className={cn(
        'absolute inset-0 size-full',
        fit === 'cover' ? 'object-cover' : 'object-contain',
        shown ? 'opacity-100' : 'opacity-0',
      )}
    />
  );
}

export interface WhepPlayerProps {
  cameraId: string;
  cameraName: string;
  /**
   * Play only while true (tile on screen, tab visible). Turning it off stops the stream
   * completely: peer connection closed, gateway resource deleted, stream session revoked.
   */
  active: boolean;
  /** Latest known camera status. A `DISABLED` camera is never requested. */
  cameraStatus?: CameraStatus;
  /** `cover` fills the tile; `contain` shows the whole picture (focused view). */
  fit?: 'cover' | 'contain';
  className?: string;
}

/**
 * Live video of one camera over WebRTC (WHEP), with a text explanation for every state that
 * is not "live". There is no audio: the element is muted, no audio is negotiated and there
 * are no playback controls.
 */
export function WhepPlayer(props: WhepPlayerProps) {
  // A different camera is a different player: nothing carries over.
  return <Player key={props.cameraId} {...props} />;
}

function Player({ cameraId, cameraName, active, cameraStatus, fit = 'cover', className }: WhepPlayerProps) {
  const videoA = useRef<HTMLVideoElement>(null);
  const videoB = useRef<HTMLVideoElement>(null);
  const [binding] = useState(() => new PlayerBinding());

  const disabled = cameraStatus === 'DISABLED';
  const shouldPlay = active && !disabled;

  useEffect(() => {
    if (!shouldPlay) return;
    // Captured now: by the time the cleanup runs on unmount React has already cleared the refs,
    // and the stream must still be released from the elements.
    const videos = [videoA.current, videoB.current] as const;
    const client = new WhepClient({
      requestSession: () => streamApi.createSession(cameraId),
      revokeSession: (sessionId) => streamApi.revokeSession(sessionId),
      transport: { open: (session, options) => getWhepTransport().open(session, options) },
      getVideo: (slot) => videos[slot],
    });
    const unbind = binding.bind(client);
    client.start();
    return () => {
      client.stop();
      unbind();
    };
  }, [shouldPlay, cameraId, binding]);

  useRealtimeEvent('stream.session_revoked', (payload) => {
    if (payload.cameraId === cameraId) binding.notifySessionRevoked(payload.sessionId, payload.reason);
  });
  useRealtimeEvent('camera.status_changed', (payload) => {
    if (payload.cameraId === cameraId) binding.notifyCameraStatus(payload.status);
  });
  useRealtimeEvent('camera.health_changed', (payload) => {
    if (payload.cameraId === cameraId && payload.lastHealthStatus === 'ONLINE') {
      binding.notifyCameraStatus('ONLINE');
    }
  });
  // The same reaction when the status arrives through a list refresh instead of an event.
  useEffect(() => {
    if (cameraStatus) binding.notifyCameraStatus(cameraStatus);
  }, [cameraStatus, binding]);

  const snapshot = useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const view: PlayerSnapshot = disabled ? { ...IDLE_SNAPSHOT, status: 'camera_disabled' } : snapshot;
  const copy = playerCopy(view);
  const live = view.status === 'live';

  return (
    <div
      className={cn('relative size-full overflow-hidden bg-[#0b1220] text-white', className)}
      data-player-state={view.status}
    >
      <Screen ref={videoA} shown={live && view.activeSlot === 0} fit={fit} cameraName={cameraName} />
      <Screen ref={videoB} shown={live && view.activeSlot === 1} fit={fit} cameraName={cameraName} />

      <div role="status" aria-live="polite" className="pointer-events-none absolute inset-0">
        {live ? (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-white uppercase">
            <Radio className="size-3.5 text-[#ff6b6b]" aria-hidden="true" />
            Live
          </span>
        ) : (
          <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-1.5 overflow-y-auto p-3 text-center">
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex shrink-0 [&>svg]:size-6',
                copy.tone === 'danger' && 'text-[#ff9aa5]',
                copy.tone === 'warning' && 'text-[#f6cf7d]',
                copy.tone === 'neutral' && 'text-white/80',
              )}
            >
              {STATE_ICON[view.status]}
            </span>
            <p className="text-sm font-semibold">{copy.title}</p>
            <p className="max-w-sm text-xs text-white/85">{copy.description}</p>
            {copy.retryLabel && (
              <Button
                variant="secondary"
                size="sm"
                className="mt-1"
                leftIcon={<RefreshCw />}
                onClick={() => binding.retry()}
              >
                {copy.retryLabel}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
