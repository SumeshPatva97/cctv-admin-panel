import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, Info, MinusCircle, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'pending';

const toneClass: Record<StatusTone, string> = {
  success: 'bg-success-soft text-success-text',
  warning: 'bg-warning-soft text-warning-text',
  danger: 'bg-danger-soft text-danger-text',
  info: 'bg-info-soft text-info-text',
  neutral: 'bg-neutral-soft text-neutral-text',
  pending: 'bg-warning-soft text-warning-text',
};

const toneIcon: Record<StatusTone, ReactNode> = {
  success: <CheckCircle2 />,
  warning: <AlertTriangle />,
  danger: <XCircle />,
  info: <Info />,
  neutral: <MinusCircle />,
  pending: <CircleDashed />,
};

export interface StatusBadgeProps {
  tone: StatusTone;
  /** The status in words — colour is never the only signal. */
  children: ReactNode;
  /** Override the tone's default icon. */
  icon?: ReactNode;
  className?: string;
}

export function StatusBadge({ tone, children, icon, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        toneClass[tone],
        className,
      )}
    >
      <span className="inline-flex shrink-0 [&>svg]:size-3.5" aria-hidden="true">
        {icon ?? toneIcon[tone]}
      </span>
      {children}
    </span>
  );
}

/** Tone + label for every status enum in the API contract. */
const STATUS_META: Record<string, { tone: StatusTone; label: string }> = {
  ACTIVE: { tone: 'success', label: 'Active' },
  INACTIVE: { tone: 'neutral', label: 'Inactive' },
  TERMINATED: { tone: 'danger', label: 'Terminated' },
  DISABLED: { tone: 'neutral', label: 'Disabled' },
  ARCHIVED: { tone: 'neutral', label: 'Archived' },
  SUSPENDED: { tone: 'danger', label: 'Suspended' },
  // cameras
  PENDING: { tone: 'pending', label: 'Pending' },
  CONFIGURING: { tone: 'info', label: 'Configuring' },
  ONLINE: { tone: 'success', label: 'Online' },
  OFFLINE: { tone: 'danger', label: 'Offline' },
  ERROR: { tone: 'danger', label: 'Error' },
  // attendance
  NOT_STARTED: { tone: 'neutral', label: 'Not started' },
  WORKING: { tone: 'success', label: 'Working' },
  ON_BREAK: { tone: 'warning', label: 'On break' },
  IN_PROGRESS: { tone: 'info', label: 'In progress' },
  COMPLETED: { tone: 'success', label: 'Completed' },
  PRESENT: { tone: 'success', label: 'Present' },
  LATE: { tone: 'warning', label: 'Late' },
  ABSENT: { tone: 'danger', label: 'Absent' },
  FLAGGED: { tone: 'warning', label: 'Flagged' },
  MISSING_CHECK_OUT: { tone: 'warning', label: 'Missing check-out' },
  // corrections
  APPROVED: { tone: 'success', label: 'Approved' },
  REJECTED: { tone: 'danger', label: 'Rejected' },
  CANCELLED: { tone: 'neutral', label: 'Cancelled' },
};

function humanize(value: string): string {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Look up the display label + tone for a contract status value. */
export function statusMeta(status: string): { tone: StatusTone; label: string } {
  return STATUS_META[status] ?? { tone: 'neutral', label: humanize(status) };
}

/** Badge for any contract status enum value (`ACTIVE`, `ONLINE`, `PENDING`, …). */
export function EntityStatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = statusMeta(status);
  return (
    <StatusBadge tone={meta.tone} className={className}>
      {meta.label}
    </StatusBadge>
  );
}
