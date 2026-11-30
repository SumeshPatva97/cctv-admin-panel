import { useCallback, useRef } from 'react';
import { newIdempotencyKey } from '@/services/api/client';

/**
 * An `Idempotency-Key` that stays the same across retries of one user action and is
 * replaced once that action has succeeded.
 *
 *   const idempotency = useIdempotencyKey();
 *   const checkIn = useApiMutation({
 *     mutationFn: () => api.post('/attendance/check-in', body, { idempotencyKey: idempotency.current() }),
 *     onSuccess: () => idempotency.reset(),   // next click is a new action → new key
 *   });
 *
 * If the request fails (network drop, timeout) the key is kept, so pressing the button
 * again replays the same action instead of creating a duplicate.
 */
export function useIdempotencyKey() {
  const key = useRef<string | null>(null);

  const current = useCallback((): string => {
    key.current ??= newIdempotencyKey();
    return key.current;
  }, []);

  const reset = useCallback((): void => {
    key.current = null;
  }, []);

  return { current, reset };
}
