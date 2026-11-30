import type { ReactNode } from 'react';
import { AlertTriangle, Clock, Coffee, LogIn, LogOut, PencilLine } from 'lucide-react';
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  EntityStatusBadge,
  StatusBadge,
} from '@/components/ui';
import { formatDuration } from '@/lib/datetime';
import { useOrgTime } from '@/state/auth';
import type { AttendanceDay, AttendanceDayDetail, AttendanceEvent, AttendanceEventType } from '@/types/api';
import { BREAK_TYPE_LABELS, CHANGE_TYPE_LABELS, EVENT_LABELS, SOURCE_LABELS, describeChange } from './format';

/** Late / flagged / adjusted / in-progress markers for an attendance day (text + icon, never colour alone). */
export function DayFlags({ day }: { day: AttendanceDay }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {day.status === 'IN_PROGRESS' && <EntityStatusBadge status="IN_PROGRESS" />}
      {day.isLate && <StatusBadge tone="warning">Late {day.lateMinutes} min</StatusBadge>}
      {day.flaggedForReview && <StatusBadge tone="danger">Flagged</StatusBadge>}
      {day.hasAdjustments && (
        <StatusBadge tone="info" icon={<PencilLine />}>
          Adjusted
        </StatusBadge>
      )}
      {day.status === 'COMPLETED' && !day.isLate && !day.flaggedForReview && !day.hasAdjustments && (
        <span className="text-muted">—</span>
      )}
    </span>
  );
}

const EVENT_ICONS: Record<AttendanceEventType, ReactNode> = {
  CHECK_IN: <LogIn />,
  CHECK_OUT: <LogOut />,
  BREAK_START: <Coffee />,
  BREAK_END: <Clock />,
  ADMIN_ADJUSTMENT: <PencilLine />,
};

interface AdjustmentMetadata {
  change?: Parameters<typeof describeChange>[0];
  before?: Record<string, string | null> | null;
  after?: Record<string, string | null> | null;
  reason?: string;
}

function AdjustmentDetails({ event }: { event: AttendanceEvent }) {
  const orgTime = useOrgTime();
  const metadata = (event.metadata ?? {}) as AdjustmentMetadata;
  const describe = (value: Record<string, string | null> | null | undefined) => {
    if (!value) return 'Nothing (new record)';
    if (value.voidedAt) return 'Removed (voided)';
    return `${orgTime.dateTime(value.startedAt)} – ${value.endedAt ? orgTime.dateTime(value.endedAt) : 'in progress'}`;
  };
  return (
    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 rounded-control bg-surface-muted p-3 text-xs sm:grid-cols-[auto_1fr]">
      {metadata.change && (
        <>
          <dt className="font-medium text-muted">Change</dt>
          <dd className="text-text">{CHANGE_TYPE_LABELS[metadata.change.type]}</dd>
        </>
      )}
      <dt className="font-medium text-muted">Before</dt>
      <dd className="text-text">{describe(metadata.before)}</dd>
      <dt className="font-medium text-muted">After</dt>
      <dd className="text-text">{describe(metadata.after)}</dd>
      <dt className="font-medium text-muted">Reason</dt>
      <dd className="text-text">{metadata.reason ?? event.note ?? '—'}</dd>
    </dl>
  );
}

export interface DayDetailProps {
  day: AttendanceDayDetail;
  /** Show the employee's name in the summary (admin view). */
  showEmployee?: boolean;
}

/**
 * Everything about one attendance day: totals, work sessions with their breaks, the full
 * event history (including adjustments with before/after, who and why) and related
 * correction requests.
 */
export function DayDetail({ day, showEmployee = false }: DayDetailProps) {
  const orgTime = useOrgTime();

  return (
    <div className="flex flex-col gap-5">
      {day.flaggedForReview && (
        <div role="note" className="flex items-start gap-2 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger-text">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-semibold">Flagged for review.</span> {day.flagReason ?? 'This record needs a second look.'}
          </p>
        </div>
      )}

      <Card>
        <CardHeader title="Summary" action={<DayFlags day={day} />} />
        <CardBody>
          <DescriptionList className="sm:grid-cols-2 lg:grid-cols-4">
            {showEmployee && (
              <DescriptionItem label="Employee">
                {day.employee.firstName} {day.employee.lastName}{' '}
                <span className="font-mono text-xs text-muted">{day.employee.employeeCode}</span>
              </DescriptionItem>
            )}
            <DescriptionItem label="Work date">{orgTime.calendarDate(day.localWorkDate, 'EEE, d MMM yyyy')}</DescriptionItem>
            <DescriptionItem label="Shift">
              {day.shift ? `${day.shift.name} (${day.shift.startLocalTime}–${day.shift.endLocalTime})` : 'No shift assigned'}
            </DescriptionItem>
            <DescriptionItem label="First check-in">{orgTime.time(day.firstCheckInAt)}</DescriptionItem>
            <DescriptionItem label="Last check-out">{orgTime.time(day.lastCheckOutAt)}</DescriptionItem>
            <DescriptionItem label="Net worked time">
              <span className="font-semibold">{formatDuration(day.netWorkSeconds)}</span>
            </DescriptionItem>
            <DescriptionItem label="Gross time">{formatDuration(day.grossWorkSeconds)}</DescriptionItem>
            <DescriptionItem label="Breaks">
              {formatDuration(day.breakSeconds)}
              <span className="text-xs text-muted"> ({formatDuration(day.deductedBreakSeconds)} unpaid)</span>
            </DescriptionItem>
          </DescriptionList>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Work sessions" description={`Times in ${day.timezone.replace(/_/g, ' ')}`} />
        {day.sessions.length === 0 ? (
          <EmptyState compact title="No work sessions" description="Nothing was recorded for this day." />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-max border-collapse text-sm">
              <caption className="sr-only">Work sessions and breaks</caption>
              <thead>
                <tr className="border-b border-border bg-surface-muted text-left text-xs font-semibold tracking-wide text-muted uppercase">
                  <th scope="col" className="px-4 py-2.5">
                    Session
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Start
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    End
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Duration
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Breaks
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Recorded by
                  </th>
                </tr>
              </thead>
              <tbody>
                {day.sessions.map((session, index) => (
                  <tr key={session.id} className="border-b border-border align-top last:border-b-0">
                    <th scope="row" className="px-4 py-3 text-left font-medium text-text">
                      Session {index + 1}
                      {session.voidedAt && (
                        <StatusBadge tone="neutral" className="ml-2">
                          Removed
                        </StatusBadge>
                      )}
                    </th>
                    <td className={session.voidedAt ? 'px-4 py-3 text-muted line-through' : 'px-4 py-3'}>
                      {orgTime.time(session.startedAt)}
                    </td>
                    <td className={session.voidedAt ? 'px-4 py-3 text-muted line-through' : 'px-4 py-3'}>
                      {session.endedAt ? orgTime.time(session.endedAt) : <EntityStatusBadge status="IN_PROGRESS" />}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatDuration(session.durationSeconds)}</td>
                    <td className="px-4 py-3">
                      {session.breaks.length === 0 ? (
                        <span className="text-muted">None</span>
                      ) : (
                        <ul className="flex flex-col gap-1">
                          {session.breaks.map((item) => (
                            <li key={item.id}>
                              {BREAK_TYPE_LABELS[item.breakType]}: {orgTime.time(item.startedAt)}–
                              {item.endedAt ? orgTime.time(item.endedAt) : 'in progress'}
                              {item.durationSeconds !== null && (
                                <span className="text-muted"> ({formatDuration(item.durationSeconds)})</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-3">{SOURCE_LABELS[session.source]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="History" description="Every recorded event for this day, oldest first. Events are never deleted." />
        <CardBody>
          {day.events.length === 0 ? (
            <p className="text-sm text-muted">No events recorded.</p>
          ) : (
            <ol className="flex flex-col gap-4" aria-label="Attendance events">
              {day.events.map((event) => (
                <li key={event.id} className="flex gap-3">
                  <span
                    className={
                      event.eventType === 'ADMIN_ADJUSTMENT'
                        ? 'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-info-soft text-info-text [&>svg]:size-4'
                        : 'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-neutral-soft text-neutral-text [&>svg]:size-4'
                    }
                    aria-hidden="true"
                  >
                    {EVENT_ICONS[event.eventType]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-text">
                      {EVENT_LABELS[event.eventType]}{' '}
                      <time dateTime={event.occurredAt} className="font-normal text-muted">
                        · {orgTime.dateTime(event.occurredAt)}
                      </time>
                    </p>
                    <p className="text-xs text-muted">
                      {event.actor ? `By ${event.actor.fullName}` : 'Recorded by the system'} · {SOURCE_LABELS[event.source]}
                    </p>
                    {event.eventType === 'ADMIN_ADJUSTMENT' ? (
                      <AdjustmentDetails event={event} />
                    ) : (
                      event.note && <p className="mt-1 text-sm text-text">“{event.note}”</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardBody>
      </Card>

      {day.corrections.length > 0 && (
        <Card>
          <CardHeader title="Correction requests" />
          <CardBody>
            <ul className="flex flex-col divide-y divide-border">
              {day.corrections.map((request) => (
                <li key={request.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-text">{describeChange(request.requestedChange, orgTime)}</p>
                    <EntityStatusBadge status={request.status} />
                  </div>
                  <p className="text-sm text-text">“{request.reason}”</p>
                  <p className="text-xs text-muted">
                    Requested by {request.requestedBy.fullName} on {orgTime.dateTime(request.createdAt)}
                    {request.reviewedBy &&
                      ` · ${request.status === 'APPROVED' ? 'approved' : 'reviewed'} by ${request.reviewedBy.fullName}`}
                    {request.reviewNote && ` — “${request.reviewNote}”`}
                  </p>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
