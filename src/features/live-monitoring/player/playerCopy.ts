import type { PlayerSnapshot } from './WhepClient';

export interface PlayerCopy {
  /** Short state name, always visible on the tile. */
  title: string;
  /** What happened and what the viewer can do. */
  description: string;
  /** Label of the retry button, when retrying can help. */
  retryLabel?: string;
  tone: 'neutral' | 'warning' | 'danger';
}

const AUTO_RETRY = ' Trying again automatically.';
const RETRIES_STOPPED = ' Automatic retries have stopped.';

function offlineDescription(snapshot: PlayerSnapshot): string {
  switch (snapshot.reason) {
    case 'source_timeout':
      return 'The camera is not sending video. It may be switched off or disconnected from the network.';
    case 'not_configured':
      return 'This camera is not available on the streaming gateway right now.';
    case 'network':
    case 'timeout':
      return 'The streaming gateway could not be reached. Check your network connection.';
    case 'stalled':
    case 'disconnected':
      return 'The video stopped arriving.';
    case 'no_frames':
      return 'The connection was made but no video arrived.';
    default:
      return 'The video could not be started.';
  }
}

/** The text shown for each player state. Every non-live state explains itself in words. */
export function playerCopy(snapshot: PlayerSnapshot): PlayerCopy {
  const retrying = snapshot.retryAt !== null;
  switch (snapshot.status) {
    case 'idle':
      return {
        title: 'Paused',
        description: 'Video is paused while this camera is not on screen.',
        tone: 'neutral',
      };
    case 'loading':
      return snapshot.reconnecting
        ? { title: 'Reconnecting…', description: 'Getting the video back.', tone: 'neutral' }
        : { title: 'Connecting…', description: 'Authorizing and starting the live video.', tone: 'neutral' };
    case 'live':
      return { title: 'Live', description: 'Live video.', tone: 'neutral' };
    case 'offline':
      return {
        title: 'Camera offline',
        description: offlineDescription(snapshot) + (retrying ? AUTO_RETRY : RETRIES_STOPPED),
        retryLabel: 'Try again',
        tone: 'danger',
      };
    case 'permission_denied':
      if (snapshot.reason === 'revoked') {
        return {
          title: 'Access revoked',
          description:
            'Your access to this live stream was withdrawn while you were watching. Contact an administrator if you still need it.',
          retryLabel: 'Check again',
          tone: 'warning',
        };
      }
      if (snapshot.reason === 'gateway_denied') {
        return {
          title: 'Permission denied',
          description:
            'The streaming gateway refused this viewing session. Your access may have changed; you can ask for a new session.',
          retryLabel: 'Try again',
          tone: 'warning',
        };
      }
      return {
        title: 'Permission denied',
        description: 'You are not allowed to watch this camera. Contact an administrator if you need access.',
        retryLabel: 'Check again',
        tone: 'warning',
      };
    case 'unsupported_codec':
      return {
        title: 'Unsupported video format',
        description:
          'This camera sends a video format your browser cannot play. An administrator needs to set the camera stream to H.264.',
        tone: 'danger',
      };
    case 'session_expired':
      return {
        title: 'Session expired',
        description:
          snapshot.reason === 'renewal_failed'
            ? 'Your viewing session ended and could not be renewed automatically.'
            : 'Your viewing session has ended.',
        retryLabel: 'Reconnect',
        tone: 'warning',
      };
    case 'gateway_unavailable':
      return {
        title: 'Streaming unavailable',
        description:
          'The streaming service is temporarily unavailable. Other parts of the application are not affected.' +
          (retrying ? AUTO_RETRY : RETRIES_STOPPED),
        retryLabel: 'Try again',
        tone: 'danger',
      };
    case 'camera_disabled':
      return {
        title: 'Camera disabled',
        description:
          'An administrator has disabled this camera. It cannot be viewed until it is enabled again.',
        tone: 'neutral',
      };
    case 'error':
      if (snapshot.reason === 'rate_limited') {
        return {
          title: 'Too many requests',
          description:
            'Live video was requested too often in a short time.' +
            (retrying ? ' Waiting before trying again.' : ''),
          retryLabel: 'Try again',
          tone: 'warning',
        };
      }
      if (snapshot.reason === 'unauthenticated') {
        return {
          title: 'Signed out',
          description: 'Your sign-in has ended. Sign in again to watch live video.',
          tone: 'warning',
        };
      }
      return {
        title: 'Could not start video',
        description:
          'The server could not authorize the live video.' + (retrying ? AUTO_RETRY : RETRIES_STOPPED),
        retryLabel: 'Try again',
        tone: 'danger',
      };
  }
}
