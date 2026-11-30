import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '@/services/api/errors';

/** Retry only failures that can plausibly succeed on a second attempt (network, 5xx). */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
      mutations: {
        // Mutations are never retried automatically; the user decides (and idempotent
        // actions reuse their Idempotency-Key when they do).
        retry: false,
      },
    },
  });
}
