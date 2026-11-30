import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui';
import { ACTION_PATHS, attendanceKeys, withReceipt } from '@/features/attendance/shared/api';
import { api, getErrorMessage, isApiError, newIdempotencyKey } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime } from '@/state/auth';
import type { AttendanceAction, AttendanceState, AttendanceToday, BreakType } from '@/types/api';

/** Tunable so tests do not have to wait for real back-off delays. */
export const actionRetryConfig = {
  /** Automatic retries (same Idempotency-Key) after a network error, timeout, 5xx or IDEMPOTENCY_IN_PROGRESS. */
  delaysMs: [800, 2000],
  timeoutMs: 15_000,
};

export interface ActionInput {
  note?: string;
  breakType?: BreakType;
}

/** One press of an action button. The key and body never change for the life of the attempt. */
interface Attempt {
  action: AttendanceAction;
  /** The state of the day when the button was pressed. */
  forState: AttendanceState;
  idempotencyKey: string;
  body: Record<string, unknown>;
}

export interface ActionFailure {
  action: AttendanceAction;
  message: string;
  /** The same request can be sent again safely (same key): show "Try again". */
  retryable: boolean;
  /** The device appears to be offline. */
  offline: boolean;
  forState: AttendanceState;
  requestId: string | null;
}

const SUCCESS_VERB: Record<AttendanceAction, string> = {
  CHECK_IN: 'Checked in',
  CHECK_OUT: 'Checked out',
  BREAK_START: 'Break started',
  BREAK_END: 'Break ended',
};

function isRetryable(error: unknown): boolean {
  if (!isApiError(error)) return true; // unexpected failure before a response (e.g. timeout)
  return error.is('NETWORK_ERROR', 'IDEMPOTENCY_IN_PROGRESS', 'RATE_LIMITED') || error.status >= 500;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Check-in / check-out / break actions with safe retries.
 *
 * - The Idempotency-Key is generated when the user presses a button and is reused for every
 *   retry of that press (automatic or via "Try again"), so a flaky connection can never
 *   create a duplicate event. A replayed response (`Idempotency-Replayed: true`) is a normal
 *   success.
 * - Only one request is in flight at a time; extra presses are ignored.
 * - `INVALID_STATE_TRANSITION` shows the server message and reloads the state of the day.
 * - A retryable failure belongs to the state it happened in: once the day moves on (the
 *   request did get through, or something changed elsewhere) it is dropped.
 */
export function useAttendanceActions(currentState: AttendanceState) {
  const queryClient = useQueryClient();
  const orgTime = useOrgTime();
  const inFlight = useRef(false);
  const failedAttempt = useRef<Attempt | null>(null);
  const [pending, setPending] = useState<AttendanceAction | null>(null);
  const [failure, setFailure] = useState<ActionFailure | null>(null);

  const send = useCallback(
    async (attempt: Attempt) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setPending(attempt.action);
      setFailure(null);
      try {
        let lastError: unknown;
        for (let tryIndex = 0; ; tryIndex++) {
          try {
            const today = await api.post<AttendanceToday>(ACTION_PATHS[attempt.action], attempt.body, {
              idempotencyKey: attempt.idempotencyKey,
              signal: AbortSignal.timeout(actionRetryConfig.timeoutMs),
            });
            failedAttempt.current = null;
            queryClient.setQueryData(attendanceKeys.today, withReceipt(today));
            void queryClient.invalidateQueries({ queryKey: qk.attendance.all });
            void queryClient.invalidateQueries({ queryKey: qk.dashboard.all });
            toast.success(`${SUCCESS_VERB[attempt.action]} at ${orgTime.time(today.serverTime)}`);
            return;
          } catch (error) {
            lastError = error;
            const delay = actionRetryConfig.delaysMs[tryIndex];
            const rateLimited = isApiError(error) && error.is('RATE_LIMITED');
            if (!isRetryable(error) || rateLimited || delay === undefined) break;
            await sleep(delay);
          }
        }

        const retryable = isRetryable(lastError);
        failedAttempt.current = retryable ? attempt : null;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const networkProblem = !isApiError(lastError) || lastError.is('NETWORK_ERROR');
        setFailure({
          action: attempt.action,
          forState: attempt.forState,
          retryable,
          offline,
          requestId: isApiError(lastError) ? lastError.requestId : null,
          message: networkProblem
            ? offline
              ? 'You are offline. Nothing was recorded twice — reconnect and try again.'
              : 'The server could not be reached. Nothing was recorded twice — try again when your connection is back.'
            : getErrorMessage(lastError),
        });
        if (isApiError(lastError) && lastError.is('INVALID_STATE_TRANSITION', 'IDEMPOTENCY_KEY_REUSED')) {
          // Our picture of the day is out of date (e.g. changed on another device).
          void queryClient.invalidateQueries({ queryKey: attendanceKeys.today });
        }
      } finally {
        inFlight.current = false;
        setPending(null);
      }
    },
    [queryClient, orgTime],
  );

  /** A button press. Pressing the same action again after a retryable failure retries that press. */
  const perform = useCallback(
    (action: AttendanceAction, input: ActionInput = {}) => {
      if (inFlight.current) return;
      const previous = failedAttempt.current;
      const attempt: Attempt =
        previous && previous.action === action && previous.forState === currentState
          ? previous
          : {
              action,
              forState: currentState,
              idempotencyKey: newIdempotencyKey(),
              body: {
                // Context only; the server clock decides the event time.
                clientTime: new Date().toISOString(),
                ...(input.note?.trim() ? { note: input.note.trim() } : {}),
                ...(action === 'BREAK_START' ? { breakType: input.breakType ?? 'REST' } : {}),
              },
            };
      void send(attempt);
    },
    [send, currentState],
  );

  /** "Try again": resend the failed press with the same key and body. */
  const retry = useCallback(() => {
    if (failedAttempt.current) void send(failedAttempt.current);
  }, [send]);

  /** Give up on the failed press and reload the real state from the server. */
  const dismiss = useCallback(() => {
    failedAttempt.current = null;
    setFailure(null);
    void queryClient.invalidateQueries({ queryKey: attendanceKeys.today });
  }, [queryClient]);

  const visibleFailure = failure && (!failure.retryable || failure.forState === currentState) ? failure : null;
  return { perform, retry, dismiss, pending, failure: visibleFailure };
}
