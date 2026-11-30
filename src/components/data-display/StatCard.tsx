import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';
import { Skeleton } from '@/components/ui/feedback';

export interface StatCardProps {
  label: string;
  /** The headline number, already formatted. */
  value: ReactNode;
  /** Context under the value (e.g. "of 42 scheduled"). */
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
  /** Makes the whole card a link to the underlying list. */
  to?: string;
  loading?: boolean;
  className?: string;
}

const iconTone = {
  primary: 'bg-primary-soft text-primary',
  success: 'bg-success-soft text-success-text',
  warning: 'bg-warning-soft text-warning-text',
  danger: 'bg-danger-soft text-danger-text',
  neutral: 'bg-neutral-soft text-neutral-text',
} as const;

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'primary',
  to,
  loading,
  className,
}: StatCardProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted">{label}</p>
        {icon && (
          <span
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-control [&>svg]:size-4.5',
              iconTone[tone],
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
      </div>
      {loading ? (
        <div role="status">
          <span className="sr-only">Loading {label}</span>
          <Skeleton className="mt-2 h-8 w-20" />
          <Skeleton className="mt-2 h-3 w-28" />
        </div>
      ) : (
        <>
          <p className="mt-1 text-3xl font-semibold tracking-tight text-text tabular-nums">{value}</p>
          {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
        </>
      )}
    </>
  );

  const classes = cn(
    'block rounded-card border border-border bg-surface p-4 shadow-card',
    to && 'transition-colors hover:border-primary/50',
    className,
  );

  return to ? (
    <Link to={to} className={classes}>
      {body}
    </Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}
