import { lazy, Suspense } from 'react';
import { CalendarCheck, Clock, Coffee, Hourglass, TimerReset } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  Card,
  CardBody,
  CardHeader,
  DateRangePicker,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  FilterBar,
  PageHeader,
  Skeleton,
  StatCard,
  StatusBadge,
} from '@/components/ui';
import { useAttendanceSummary } from '@/features/attendance/shared/api';
import { checkRange, useDefaultRange } from '@/features/attendance/shared/useDateRange';
import { formatDuration } from '@/lib/datetime';
import { useOrgTime } from '@/state/auth';

// Recharts is only loaded when there is something to plot.
const HoursChart = lazy(() => import('./HoursChart').then((module) => ({ default: module.HoursChart })));

/** `/me/working-hours` — the employee's own totals over a date range. */
export default function MyWorkingHoursPage() {
  const orgTime = useOrgTime();
  const defaults = useDefaultRange(30);
  const [searchParams, setSearchParams] = useSearchParams();
  const from = searchParams.get('from') ?? defaults.from;
  const to = searchParams.get('to') ?? defaults.to;
  const range = checkRange(from, to);
  const summary = useAttendanceSummary(from, to, range.error === null);
  const data = summary.data;
  const hasCustomRange = from !== defaults.from || to !== defaults.to;

  const setRange = (next: { from: string; to: string }) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next.from === defaults.from) params.delete('from');
        else params.set('from', next.from);
        if (next.to === defaults.to) params.delete('to');
        else params.set('to', next.to);
        return params;
      },
      { replace: true },
    );

  const difference = data ? data.netWorkSeconds - data.scheduledSeconds : 0;

  return (
    <>
      <PageHeader
        title="Working Hours"
        description="Your worked time for a period, compared with your scheduled hours."
      />

      <Card className="mb-5">
        <FilterBar
          label="Choose a period"
          className="border-b-0"
          hasActiveFilters={hasCustomRange}
          onReset={() => setRange(defaults)}
        >
          <DateRangePicker
            label="Date range"
            today={defaults.today}
            max={defaults.today}
            value={{ from, to }}
            onChange={setRange}
          />
        </FilterBar>
      </Card>

      {range.error ? (
        <Card>
          <EmptyState compact title="Choose a date range" description={range.error} />
        </Card>
      ) : summary.isError && !data ? (
        <Card>
          <ErrorState
            error={summary.error}
            title="Could not load your working hours"
            onRetry={() => void summary.refetch()}
          />
        </Card>
      ) : (
        <>
          <section aria-label="Totals" className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <StatCard
              label="Worked"
              value={data ? formatDuration(data.netWorkSeconds) : ''}
              hint="Net of unpaid breaks"
              icon={<Clock />}
              loading={!data}
              className="col-span-2 lg:col-span-1"
            />
            <StatCard
              label="Scheduled"
              value={data ? formatDuration(data.scheduledSeconds) : ''}
              hint={
                data
                  ? difference >= 0
                    ? `${formatDuration(difference)} over`
                    : `${formatDuration(-difference)} under`
                  : undefined
              }
              icon={<Hourglass />}
              tone="neutral"
              loading={!data}
            />
            <StatCard
              label="Days worked"
              value={data?.daysWorked ?? ''}
              icon={<CalendarCheck />}
              tone="success"
              loading={!data}
            />
            <StatCard
              label="Late days"
              value={data?.lateDays ?? ''}
              icon={<TimerReset />}
              tone={data && data.lateDays > 0 ? 'warning' : 'neutral'}
              loading={!data}
            />
            <StatCard
              label="Breaks"
              value={data ? formatDuration(data.breakSeconds) : ''}
              hint={data ? `${formatDuration(data.grossWorkSeconds)} on shift in total` : undefined}
              icon={<Coffee />}
              tone="neutral"
              loading={!data}
            />
          </section>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Hours worked per day" description={`${orgTime.calendarDate(from)} – ${orgTime.calendarDate(to)}`} />
              <CardBody>
                {!data ? (
                  <Skeleton className="h-56 w-full" />
                ) : data.days.length === 0 ? (
                  <EmptyState
                    compact
                    title="No attendance in this period"
                    description="Check in from the Overview page to start recording your hours."
                  />
                ) : (
                  <Suspense fallback={<Skeleton className="h-56 w-full" />}>
                    <HoursChart days={data.days} />
                  </Suspense>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Daily totals" />
              {!data ? (
                <div className="p-4">
                  <Skeleton className="h-40 w-full" />
                </div>
              ) : data.days.length === 0 ? (
                <EmptyState compact title="Nothing to list" />
              ) : (
                <div className="relative max-h-80 overflow-auto">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Worked time per day</caption>
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-left text-xs font-semibold tracking-wide text-muted uppercase">
                        <th scope="col" className="px-4 py-2.5">
                          Date
                        </th>
                        <th scope="col" className="px-4 py-2.5 text-right">
                          Worked
                        </th>
                        <th scope="col" className="px-4 py-2.5">
                          Notes
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...data.days].reverse().map((day) => (
                        <tr key={day.localWorkDate} className="border-b border-border last:border-b-0">
                          <th scope="row" className="px-4 py-2.5 text-left font-medium whitespace-nowrap text-text">
                            {orgTime.calendarDate(day.localWorkDate, 'EEE, d MMM')}
                          </th>
                          <td className="px-4 py-2.5 text-right tabular-nums">{formatDuration(day.netWorkSeconds)}</td>
                          <td className="px-4 py-2.5">
                            <span className="flex flex-wrap gap-1">
                              {day.isLate && <StatusBadge tone="warning">Late</StatusBadge>}
                              {day.status === 'IN_PROGRESS' && <EntityStatusBadge status="IN_PROGRESS" />}
                              {!day.isLate && day.status === 'COMPLETED' && <span className="text-muted">—</span>}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="border-t border-border px-4 py-3 text-xs text-muted">
                Need the details of a day?{' '}
                <Link to="/me/attendance" className="font-medium text-primary hover:underline">
                  Open My Attendance
                </Link>
              </p>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
