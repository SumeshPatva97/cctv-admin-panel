import { useEffect, useRef } from 'react';
import { realtime } from '@/services/realtime';
import type { RealtimeEventName, RealtimeEvents } from '@/types/api';

/**
 * Run `handler` whenever the server pushes `event` (contract §9). The default behaviour —
 * invalidating the related queries — already happens globally; use this hook only for
 * extra, screen-specific reactions (e.g. tearing down a revoked stream).
 *
 *   useRealtimeEvent('stream.session_revoked', ({ sessionId }) => { … });
 *
 * The handler may change between renders without resubscribing.
 */
export function useRealtimeEvent<E extends RealtimeEventName>(
  event: E,
  handler: (payload: RealtimeEvents[E]) => void,
  options: { enabled?: boolean } = {},
): void {
  const { enabled = true } = options;
  const latest = useRef(handler);

  useEffect(() => {
    latest.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!enabled) return;
    return realtime.on(event, (payload) => latest.current(payload));
  }, [event, enabled]);
}
