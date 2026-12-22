import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Coffee, LogIn, LogOut, Play, RefreshCw, WifiOff } from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from '@/components/ui';
import { attendanceKeys, useAttendanceToday, type TodaySnapshot } from '@/features/attendance/shared/api';
import { DayFlags } from '@/features/attendance/shared/DayDetail';
import { BREAK_TYPE_LABELS, BREAK_TYPE_OPTIONS, STATE_LABELS, formatClock } from '@/features/attendance/shared/format';
import { useRealtimeEvent } from '@/hooks/useRealtimeEvent';
import { cn } from '@/lib/cn';
import { addCalendarDays, formatDuration } from '@/lib/datetime';
import { api } from '@/services/api';
import { useCurrentUser, useOrgTime } from '@/state/auth';
import type { AttendanceDay, BreakType } from '@/types/api';
import { useAttendanceActions } from './useAttendanceActions';
import { useLiveTotals } from './useLiveClock';

const bigButton = 'h-14 w-full text-base sm:text-lg';

function Timer({ label, seconds, emphasis = false }: { label: string; seconds: number; emphasis?: boolean }) {
  return (
    <div className={emphasis ? 'text-center' : 'flex-1 text-center'}>
      <p className={cn('font-medium text-muted', emphasis ? 'text-sm' : 'text-xs')}>{label}</p>
      {/* role="timer" is not announced on every tick; state changes are announced via the status line. */}
      <p
        role="timer"
        aria-label={label}
        className={cn(
          'font-semibold tracking-tight text-text tabular-nums',
          emphasis ? 'text-5xl leading-tight sm:text-6xl' : 'text-lg',
        )}
      >
        {formatClock(seconds)}
      </p>
    </div>
  );
}

function TodayPanel({ today }: { today: TodaySnapshot }) {
  const orgTime = useOrgTime();
  const live = useLiveTotals(today);
  const actions = useAttendanceActions(today.state);
  const noteId = useId();
  const breakTypeId = useId();
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [breakType, setBreakType] = useState<BreakType>('REST');

  // A note belongs to one check-in/out: clear it when the state of the day changes.
  const [seenState, setSeenState] = useState(today.state);
  if (seenState !== today.state) {
    setSeenState(today.state);
    setNote('');
    setNoteOpen(false);
  }

  const allowed = new Set(today.allowedActions);
  const busy = actions.pending !== null;
  const stateTone =
    today.state === 'WORKING' ? 'success' : today.state === 'ON_BREAK' ? 'warning' : today.state === 'COMPLETED' ? 'info' : 'neutral';
  const scheduledToday = today.shift !== null;

  const statusLine =
    today.state === 'WORKING' && today.openSession
      ? `Checked in at ${orgTime.time(today.openSession.startedAt)}`
      : today.state === 'ON_BREAK' && today.openBreak
        ? `${BREAK_TYPE_LABELS[today.openBreak.breakType]} since ${orgTime.time(today.openBreak.startedAt)}`
        : today.state === 'COMPLETED' && today.day?.lastCheckOutAt
          ? `Checked out at ${orgTime.time(today.day.lastCheckOutAt)}`
          : scheduledToday
            ? `Your shift starts at ${today.shift!.startLocalTime}`
            : 'You have no shift scheduled today';

  return (
    <Card>
      <CardBody className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div aria-live="polite" className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={stateTone} className="px-2.5 py-1 text-sm">
              {STATE_LABELS[today.state]}
            </StatusBadge>
            <span className="text-sm text-muted">{statusLine}</span>
          </div>
          {today.day && (today.day.isLate || today.day.flaggedForReview || today.day.hasAdjustments) && (
            <DayFlags day={{ ...today.day, status: 'COMPLETED' }} />
          )}
        </div>

        <Timer label="Worked today" seconds={live.netSeconds} emphasis />

        <div className="flex divide-x divide-border rounded-control border border-border py-2">
          <Timer label="Total on shift" seconds={live.grossSeconds} />
          <Timer label="Breaks" seconds={live.breakSeconds} />
          {today.state === 'ON_BREAK' && <Timer label="This break" seconds={live.currentBreakSeconds} />}
        </div>

        {actions.failure && (
          <div
            role="alert"
            className={cn(
              'flex flex-col gap-3 rounded-control border px-4 py-3 text-sm',
              actions.failure.retryable
                ? 'border-warning/50 bg-warning-soft text-warning-text'
                : 'border-danger/40 bg-danger-soft text-danger-text',
            )}
          >
            <p className="flex items-start gap-2">
              {actions.failure.offline ? (
                <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {actions.failure.message}
                {actions.failure.requestId && (
                  <span className="mt-1 block text-xs">
                    Reference: <code className="font-mono">{actions.failure.requestId}</code>
                  </span>
                )}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              {actions.failure.retryable && (
                <Button size="sm" leftIcon={<RefreshCw />} loading={busy} onClick={actions.retry}>
                  Try again
                </Button>
              )}
              <Button size="sm" variant="secondary" disabled={busy} onClick={actions.dismiss}>
                {actions.failure.retryable ? 'Cancel' : 'Dismiss'}
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3">
          {allowed.has('CHECK_IN') && (
            <Button
              className={bigButton}
              leftIcon={<LogIn />}
              loading={actions.pending === 'CHECK_IN'}
              disabled={busy}
              onClick={() => actions.perform('CHECK_IN', { note })}
            >
              {today.state === 'COMPLETED' ? 'Check in again' : 'Check in'}
            </Button>
          )}

          {allowed.has('BREAK_END') && (
            <Button
              className={bigButton}
              leftIcon={<Play />}
              loading={actions.pending === 'BREAK_END'}
              disabled={busy}
              onClick={() => actions.perform('BREAK_END')}
            >
              End break
            </Button>
          )}

          {allowed.has('CHECK_OUT') && (
            <Button
              className={bigButton}
              variant={today.state === 'ON_BREAK' ? 'secondary' : 'primary'}
              leftIcon={<LogOut />}
              loading={actions.pending === 'CHECK_OUT'}
              disabled={busy}
              onClick={() => actions.perform('CHECK_OUT', { note })}
            >
              Check out
            </Button>
          )}

          {allowed.has('BREAK_START') && (
            <div className="flex flex-col gap-2 rounded-control border border-border p-3 sm:flex-row sm:items-end">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor={breakTypeId} className="text-xs font-medium text-muted">
                  Break type
                </label>
                <Select
                  id={breakTypeId}
                  value={breakType}
                  onValueChange={(value) => setBreakType(value as BreakType)}
                  options={BREAK_TYPE_OPTIONS}
                  disabled={busy}
                />
              </div>
              <Button
                variant="secondary"
                className="h-12 sm:h-10"
                leftIcon={<Coffee />}
                loading={actions.pending === 'BREAK_START'}
                disabled={busy}
                onClick={() => actions.perform('BREAK_START', { breakType })}
              >
                Start break
              </Button>
            </div>
          )}

          {(allowed.has('CHECK_IN') || allowed.has('CHECK_OUT')) &&
            (noteOpen ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={noteId} className="text-xs font-medium text-muted">
                  Note for your next check-{allowed.has('CHECK_IN') ? 'in' : 'out'} (optional)
                </label>
                <Textarea
                  id={noteId}
                  rows={2}
                  maxLength={500}
                  value={note}
                  disabled={busy}
                  placeholder="e.g. Working from the warehouse today"
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            ) : (
              <Button variant="ghost" size="sm" className="self-start" onClick={() => setNoteOpen(true)}>
                Add a note
              </Button>
            ))}
        </div>

        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-border pt-4 text-sm text-muted">
          <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          {today.shift ? (
            <span>
              <span className="font-medium text-text">{today.shift.name}</span> · {today.shift.startLocalTime}–
              {today.shift.endLocalTime} · late after {today.shift.lateGraceMinutes} min
            </span>
          ) : (
            <span>No shift is assigned for this day. You can still check in.</span>
          )}
        </p>
      </CardBody>
    </Card>
  );
}

function RecentDays() {
  const orgTime = useOrgTime();
  const today = orgTime.today();
  const from = addCalendarDays(today, -13);
  const recent = useQuery({
    queryKey: [...attendanceKeys.myList, 'recent', from, today],
    queryFn: ({ signal }) =>
      api.list<AttendanceDay>('/attendance/me', {
        // Newest first is the endpoint's fixed order.
        query: { from, to: today, pageSize: 7 },
        signal,
      }),
  });

  return (
    <Card>
      <CardHeader
        title="Recent days"
        action={
          <Link to="/me/attendance" className="text-xs font-medium text-primary hover:underline">
            View all attendance
          </Link>
        }
      />
      {recent.isPending ? (
        <div className="p-4">
          <LoadingSkeleton lines={4} label="Loading recent days" />
        </div>
      ) : recent.isError ? (
        <ErrorState compact error={recent.error} onRetry={() => void recent.refetch()} />
      ) : recent.data.data.length === 0 ? (
        <EmptyState
          compact
          title="No attendance recorded yet"
          description="Your days appear here once you have checked in."
        />
      ) : (
        <ul className="divide-y divide-border">
          {recent.data.data.map((day) => (
            <li key={day.id}>
              <Link
                to={`/me/attendance/${day.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-muted"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text">{orgTime.calendarDate(day.localWorkDate, 'EEE, d MMM')}</p>
                  <p className="text-xs text-muted">
                    {orgTime.time(day.firstCheckInAt)} – {day.lastCheckOutAt && day.status === 'COMPLETED' ? orgTime.time(day.lastCheckOutAt) : 'in progress'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold text-text tabular-nums">{formatDuration(day.netWorkSeconds)}</span>
                  {day.isLate ? <EntityStatusBadge status="LATE" /> : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Employee landing page: today, the check-in/out and break actions, and recent days. */
export default function OverviewPage() {
  const user = useCurrentUser();
  const orgTime = useOrgTime();
  const today = useAttendanceToday();
  const { refetch } = today;

  // The global handler already invalidates attendance queries on this event; refetching here
  // as well keeps the timers in step even if this query was fresh.
  useRealtimeEvent('attendance.updated', () => void refetch());

  return (
    <div className="mx-auto w-full max-w-2xl">
      <PageHeader
        title="Overview"
        description={
          today.data
            ? `${user.employee?.firstName ?? user.fullName}, ${orgTime.calendarDate(today.data.localDate, 'EEEE, d MMMM yyyy')} · times in ${today.data.timezone.replace(/_/g, ' ')}`
            : `Welcome, ${user.employee?.firstName ?? user.fullName}`
        }
      />
      <div className="flex flex-col gap-5">
        {today.isPending ? (
          <Card className="flex flex-col items-center gap-4 p-6" aria-busy="true">
            <span className="sr-only" role="status">
              Loading your attendance
            </span>
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-14 w-56" />
            <Skeleton className="h-14 w-full" />
          </Card>
        ) : today.isError && !today.data ? (
          <Card>
            <ErrorState
              error={today.error}
              title="Could not load your attendance"
              onRetry={() => void today.refetch()}
            />
          </Card>
        ) : today.data ? (
          <TodayPanel today={today.data} />
        ) : null}
        <RecentDays />
      </div>
    </div>
  );
}
