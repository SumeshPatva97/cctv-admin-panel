import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { apiOrigin } from '@/lib/env';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type { RealtimeEventName } from '@/types/api';
import { REALTIME_EVENTS, createRealtimeClient, type RealtimeClient } from './client';

/** The application-wide realtime client. Connected/disconnected by `<RealtimeProvider>`. */
export const realtime: RealtimeClient = createRealtimeClient({
  url: apiOrigin(),
  onUnauthenticated: () => api.refreshSession().catch(() => false),
});

/**
 * Default reaction to each contract §9 event: invalidate the query keys whose data the
 * event makes stale. Screens get fresh data without subscribing to anything themselves.
 */
export const REALTIME_INVALIDATIONS: Record<RealtimeEventName, readonly QueryKey[]> = {
  'attendance.updated': [qk.attendance.all, qk.dashboard.all, qk.reports.all],
  'correction.updated': [qk.corrections.all, qk.attendance.all, qk.dashboard.all],
  'camera.status_changed': [qk.cameras.all, qk.dashboard.all],
  'camera.health_changed': [qk.cameras.all, qk.dashboard.all],
  'stream.session_revoked': [qk.streamSessions.all],
};

/** Wire the default invalidations. Returns a cleanup function. */
export function bindRealtimeInvalidation(client: RealtimeClient, queryClient: QueryClient): () => void {
  const unsubscribers = REALTIME_EVENTS.map((event) =>
    client.on(event, () => {
      for (const queryKey of REALTIME_INVALIDATIONS[event]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }),
  );
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe();
  };
}

export { REALTIME_EVENTS, createRealtimeClient } from './client';
export type { RealtimeClient, RealtimeStatus } from './client';
