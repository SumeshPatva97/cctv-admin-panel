import { useEffect, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { env } from '@/lib/env';
import { useAuth } from '@/state/auth/hooks';
import { bindRealtimeInvalidation, realtime } from './index';

/**
 * Connects the realtime socket once the user is signed in, disconnects on logout/session
 * loss, and applies the default query invalidations for every contract event.
 *
 * In mock-API development mode there is no Socket.IO server, so no connection is opened;
 * `realtime.emitLocal(...)` can still be used to simulate events.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { state } = useAuth();
  const userId = state.status === 'authenticated' ? state.user.id : null;

  useEffect(() => bindRealtimeInvalidation(realtime, queryClient), [queryClient]);

  useEffect(() => {
    if (!userId || env.mocksEnabled || import.meta.env.MODE === 'test') return;
    void realtime.connect();
    return () => realtime.disconnect();
  }, [userId]);

  return children;
}
