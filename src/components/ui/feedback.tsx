import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { cn } from '@/lib/cn';
import { getErrorMessage, isApiError } from '@/services/api/errors';
import { Button } from './Button';

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <span role="status" className="inline-flex items-center">
      <Loader2 className={cn('size-5 animate-spin text-primary', className)} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Full-area loading indicator for route transitions and first loads. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-48 flex-1 items-center justify-center p-8">
      <Spinner className="size-7" label={label} />
    </div>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  /** Explain why it is empty and how to add data. */
  description?: ReactNode;
  /** Primary next step (button or link). */
  action?: ReactNode;
  className?: string;
  /** Tighter layout for use inside cards and table bodies. */
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, className, compact }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'px-4 py-8' : 'px-6 py-14',
        className,
      )}
    >
      <div
        className="mb-3 flex size-11 items-center justify-center rounded-full bg-neutral-soft text-muted [&>svg]:size-5"
        aria-hidden="true"
      >
        {icon ?? <Inbox />}
      </div>
      <p className="text-sm font-semibold text-text">{title}</p>
      {description && <p className="mt-1 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  /** The thrown error (an `ApiError` shows its message and request id). */
  error?: unknown;
  title?: ReactNode;
  description?: ReactNode;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
}

/**
 * Failure placeholder. Permission errors get a dedicated message; every API error shows its
 * request id so support can trace it.
 */
export function ErrorState({ error, title, description, onRetry, className, compact }: ErrorStateProps) {
  const forbidden = isApiError(error) && error.code === 'FORBIDDEN';
  const requestId = isApiError(error) ? error.requestId : null;
  const heading = title ?? (forbidden ? 'You do not have access to this' : 'Something went wrong');
  const body =
    description ??
    (forbidden
      ? 'Your role does not include permission to view this information. Contact an administrator if you need access.'
      : getErrorMessage(error));

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'px-4 py-8' : 'px-6 py-14',
        className,
      )}
    >
      <div
        className={cn(
          'mb-3 flex size-11 items-center justify-center rounded-full [&>svg]:size-5',
          forbidden ? 'bg-warning-soft text-warning-text' : 'bg-danger-soft text-danger-text',
        )}
        aria-hidden="true"
      >
        {forbidden ? <ShieldAlert /> : <AlertTriangle />}
      </div>
      <p className="text-sm font-semibold text-text">{heading}</p>
      <p className="mt-1 max-w-md text-sm text-muted">{body}</p>
      {requestId && (
        <p className="mt-2 text-xs text-muted">
          Reference: <code className="rounded bg-neutral-soft px-1 py-0.5 font-mono">{requestId}</code>
        </p>
      )}
      {onRetry && !forbidden && (
        <Button variant="secondary" size="sm" className="mt-4" leftIcon={<RefreshCw />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Animated placeholder block. Decorative: pair it with an `aria-busy` region or `PageLoader`. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-md bg-neutral-soft', className)} />;
}

/** Text-line placeholders, announced once as "Loading". */
export function LoadingSkeleton({
  lines = 3,
  className,
  label = 'Loading',
}: {
  lines?: number;
  className?: string;
  label?: string;
}) {
  return (
    <div role="status" className={cn('flex flex-col gap-3', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={cn('h-4', index === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}
