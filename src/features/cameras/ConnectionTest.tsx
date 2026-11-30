import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { Spinner } from '@/components/ui';
import { useApiMutation } from '@/hooks/useApiMutation';
import { cn } from '@/lib/cn';
import { getErrorMessage, isApiError } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime } from '@/state/auth';
import type { ConnectionTestResult } from '@/types/api';
import { TEST_CONNECTION_TIMEOUT_MS, camerasApi } from './api';
import { connectionTestCopy } from './status';

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * `POST /cameras/:id/test-connection` with the 20 s client timeout the contract asks for.
 * The result (or failure) stays available on the returned mutation until the next run.
 */
export function useConnectionTest(cameraId: string) {
  return useApiMutation<ConnectionTestResult>({
    mutationFn: async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TEST_CONNECTION_TIMEOUT_MS);
      try {
        return await camerasApi.testConnection(cameraId, controller.signal);
      } finally {
        clearTimeout(timer);
      }
    },
    // The outcome is rendered in place (it needs more room than a toast).
    errorMessage: false,
    // A test records a health check and can change the camera status.
    invalidate: [qk.cameras.all, qk.dashboard.all],
  });
}

export type ConnectionTest = ReturnType<typeof useConnectionTest>;

function Panel({
  tone,
  icon,
  title,
  children,
  alert,
}: {
  tone: 'success' | 'danger' | 'warning' | 'neutral';
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-3 rounded-control border px-3 py-3 text-sm',
        tone === 'success' && 'border-success/40 bg-success-soft text-success-text',
        tone === 'danger' && 'border-danger/40 bg-danger-soft text-danger-text',
        tone === 'warning' && 'border-warning/40 bg-warning-soft text-warning-text',
        tone === 'neutral' && 'border-border bg-surface-muted text-text',
      )}
    >
      <span className="mt-0.5 inline-flex shrink-0 [&>svg]:size-5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children}
      </div>
    </div>
  );
}

/**
 * Progress and outcome of a connection test. The outcome is explained per result `code`; the
 * server's own message is shown as a secondary detail (it may carry a warning, e.g. that the
 * camera also sends audio) and never contains credentials or addresses.
 */
export function ConnectionTestResultPanel({ test }: { test: ConnectionTest }) {
  const orgTime = useOrgTime();

  if (test.isPending) {
    return (
      <Panel
        tone="neutral"
        icon={<Spinner className="size-5" label="Testing" />}
        title="Testing the connection…"
      >
        <p className="mt-0.5 text-muted">
          The streaming gateway is contacting the camera. This can take up to 20 seconds.
        </p>
      </Panel>
    );
  }

  if (test.isError) {
    const error = test.error;
    if (isAbortError(error)) {
      return (
        <Panel tone="warning" icon={<Clock />} title="The test took too long" alert>
          <p className="mt-0.5">
            No result arrived within 20 seconds. The test may still finish on the server — check the recent
            health checks in a moment, or try again.
          </p>
        </Panel>
      );
    }
    if (isApiError(error) && error.is('RATE_LIMITED')) {
      const wait = error.retryAfterSeconds;
      return (
        <Panel tone="warning" icon={<Clock />} title="Too many connection tests" alert>
          <p className="mt-0.5">
            Tests are limited so cameras are not overloaded.{' '}
            {wait ? `Try again in ${wait} second${wait === 1 ? '' : 's'}.` : 'Try again in a moment.'}
          </p>
        </Panel>
      );
    }
    if (isApiError(error) && error.is('STREAMING_UNAVAILABLE')) {
      return (
        <Panel
          tone="danger"
          icon={<AlertTriangle />}
          title={connectionTestCopy('GATEWAY_UNAVAILABLE').title}
          alert
        >
          <p className="mt-0.5">{connectionTestCopy('GATEWAY_UNAVAILABLE').help}</p>
        </Panel>
      );
    }
    return (
      <Panel tone="danger" icon={<AlertTriangle />} title="The test could not be run" alert>
        <p className="mt-0.5">{getErrorMessage(error)}</p>
        {isApiError(error) && error.requestId && (
          <p className="mt-1 text-xs">
            Reference: <code className="font-mono">{error.requestId}</code>
          </p>
        )}
      </Panel>
    );
  }

  const result = test.data;
  if (!result) return null;
  const copy = connectionTestCopy(result.code);

  return (
    <Panel
      tone={result.ok ? 'success' : 'danger'}
      icon={result.ok ? <CheckCircle2 /> : <XCircle />}
      title={copy.title}
      alert={!result.ok}
    >
      <p className="mt-0.5">{copy.help}</p>
      {result.message && (
        <p className="mt-1 text-xs">
          Server message: <span className="font-medium">{result.message}</span>
        </p>
      )}
      <p className="mt-1 text-xs opacity-90">
        Result code <code className="font-mono">{result.code}</code>
        {result.latencyMs !== null ? ` · answered in ${result.latencyMs} ms` : ''}
        {' · tested '}
        {orgTime.dateTime(result.checkedAt)}
      </p>
    </Panel>
  );
}
