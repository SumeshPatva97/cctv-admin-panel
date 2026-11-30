import { lazy, Suspense, useId, type ReactNode } from 'react';
import { Cctv, Clock, Coffee, RefreshCw, UserCheck, UserX } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  Button,
  ButtonLink,
  Card,
  CardBody,
  CardHeader,
  DateInput,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  LoadingSkeleton,
  PageHeader,
  Skeleton,
  StatCard,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { Can, useOrgTime, usePermissions } from '@/state/auth';
import type { DashboardCameras, DashboardSummary } from '@/types/api';
import { useDashboardSummary } from './api';

// Recharts is only needed when the trend section is visible.
const AttendanceTrendChart = lazy(() =>
  import('./AttendanceTrendChart').then((module) => ({ default: module.AttendanceTrendChart })),
);

function humanizeAction(action: string): string {
  const text = action.replace(/[._]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Section({
  title,
  description,
  action,
  children,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <Card className={cn('flex flex-col', className)}>
      <section aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
        <CardHeader id={headingId} title={title} description={description} action={action} />
        <CardBody className="flex-1">{children}</CardBody>
      </section>
    </Card>
  );
}

const CAMERA_ROWS: { key: keyof DashboardCameras; status: string; bar: string }[] = [
  { key: 'online', status: 'ONLINE', bar: 'bg-success' },
  { key: 'offline', status: 'OFFLINE', bar: 'bg-danger' },
  { key: 'error', status: 'ERROR', bar: 'bg-danger-hover' },
  { key: 'pending', status: 'PENDING', bar: 'bg-warning' },
  { key: 'disabled', status: 'DISABLED', bar: 'bg-border-control' },
];

function CameraHealth({ cameras }: { cameras: DashboardCameras }) {
  if (cameras.total === 0) {
    return (
      <EmptyState
        compact
        icon={<Cctv />}
        title="No cameras registered"
        description="Register a camera to see its health here."
        action={
          <Can permission="cameras:manage">
            <ButtonLink to="/cameras" variant="secondary" size="sm">
              Go to Cameras
            </ButtonLink>
          </Can>
        }
      />
    );
  }
  return (
    <div>
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {CAMERA_ROWS.filter((row) => cameras[row.key] > 0).map((row) => (
          <div
            key={row.key}
            className={row.bar}
            style={{ width: `${(cameras[row.key] / cameras.total) * 100}%` }}
          />
        ))}
      </div>
      <dl className="mt-4 flex flex-col gap-2.5">
        {CAMERA_ROWS.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-3">
            <dt>
              <EntityStatusBadge status={row.status} />
            </dt>
            <dd className="text-sm font-semibold text-text tabular-nums">{cameras[row.key]}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 border-t border-border pt-3 text-xs text-muted">
        {cameras.total} camera{cameras.total === 1 ? '' : 's'} in your scope.{' '}
        <Link to="/cameras" className="font-medium text-primary hover:underline">
          View cameras
        </Link>
      </p>
    </div>
  );
}

function Exceptions({ summary }: { summary: DashboardSummary }) {
  const exceptions = summary.exceptions ?? [];
  if (exceptions.length === 0) {
    return (
      <EmptyState
        compact
        icon={<UserCheck />}
        title="No exceptions"
        description={
          summary.attendance && summary.attendance.scheduled === 0
            ? 'Nobody is scheduled to work on this date.'
            : 'Everyone scheduled on this date is accounted for.'
        }
      />
    );
  }
  return (
    <ul className="-my-2 divide-y divide-border">
      {exceptions.map((exception, index) => (
        <li
          key={`${exception.employeeId}-${exception.type}-${index}`}
          className="flex items-start justify-between gap-3 py-2.5"
        >
          <div className="min-w-0">
            <Link
              to={`/employees/${exception.employeeId}`}
              className="text-sm font-medium text-text hover:text-primary hover:underline"
            >
              {exception.employeeName}
            </Link>
            <p className="text-xs text-muted">{exception.detail}</p>
          </div>
          <EntityStatusBadge status={exception.type} className="mt-0.5 shrink-0" />
        </li>
      ))}
    </ul>
  );
}

function RecentActivity({ summary }: { summary: DashboardSummary }) {
  const orgTime = useOrgTime();
  const items = summary.recentActivity ?? [];
  if (items.length === 0) {
    return (
      <EmptyState
        compact
        title="No activity yet"
        description="Sign-ins, record changes and exports will be listed here as they happen."
      />
    );
  }
  return (
    <ul className="-my-2 divide-y divide-border">
      {items.map((item) => (
        <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-text">{humanizeAction(item.action)}</p>
            <p className="truncate text-xs text-muted">
              {item.actorName ?? 'System'} · {item.entityType.replace(/_/g, ' ')}
            </p>
          </div>
          <time
            dateTime={item.createdAt}
            title={orgTime.dateTime(item.createdAt)}
            className="shrink-0 text-xs whitespace-nowrap text-muted"
          >
            {orgTime.relative(item.createdAt)}
          </time>
        </li>
      ))}
    </ul>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {['Present today', 'Absent today', 'Late arrivals', 'On break', 'Online cameras'].map((label) => (
          <StatCard key={label} label={label} value="" loading />
        ))}
      </div>
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <LoadingSkeleton lines={2} label="Loading dashboard" />
          <Skeleton className="mt-4 h-56 w-full" />
        </Card>
        <Card className="p-4">
          <LoadingSkeleton lines={5} />
        </Card>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const orgTime = useOrgTime();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = orgTime.today();
  const dateParam = searchParams.get('date');
  const date =
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dateParam <= today ? dateParam : undefined;
  const dateInputId = useId();

  const query = useDashboardSummary(date);
  const summary = query.data;
  const isToday = !date || date === today;
  const dayWord = isToday ? 'today' : 'that day';

  const setDate = (value: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (!value || value === today) next.delete('date');
        else next.set('date', value);
        return next;
      },
      { replace: true },
    );

  const attendance = summary?.attendance ?? null;
  const cameras = summary?.cameras ?? null;
  const nothingVisible =
    summary !== undefined &&
    !attendance &&
    !cameras &&
    !summary.trend &&
    !summary.exceptions &&
    !summary.recentActivity &&
    summary.pendingCorrections === null;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={
          summary
            ? `${orgTime.calendarDate(summary.date, 'EEEE, d MMMM yyyy')} · updated ${orgTime.time(summary.generatedAt)} (${summary.timezone})`
            : 'Attendance and camera status at a glance.'
        }
        actions={
          <>
            <div className="flex items-center gap-2">
              <label htmlFor={dateInputId} className="text-sm font-medium text-muted">
                Date
              </label>
              <DateInput
                id={dateInputId}
                className="w-40"
                value={date ?? today}
                max={today}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <Button
              variant="secondary"
              leftIcon={<RefreshCw />}
              loading={query.isFetching && !query.isPending}
              onClick={() => void query.refetch()}
            >
              Refresh
            </Button>
          </>
        }
      />

      {query.isPending && <DashboardSkeleton />}

      {query.isError && !summary && (
        <Card>
          <ErrorState
            error={query.error}
            title="Could not load the dashboard"
            onRetry={() => void query.refetch()}
          />
        </Card>
      )}

      {summary && nothingVisible && (
        <Card>
          <EmptyState
            title="Nothing to show for your role"
            description="Your role can open the dashboard but has no access to attendance, camera or audit data. Ask an administrator if you need any of these."
          />
        </Card>
      )}

      {summary && !nothingVisible && (
        <>
          {attendance && attendance.activeEmployees === 0 && (
            <Card className="mb-5">
              <EmptyState
                compact
                title="No employees yet"
                description="Attendance figures appear once employees exist and are assigned to shifts."
                action={
                  <Can permission="employees:manage">
                    <ButtonLink to="/employees" size="sm">
                      Add employees
                    </ButtonLink>
                  </Can>
                }
              />
            </Card>
          )}

          <section aria-label="Key figures" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            {attendance && (
              <>
                <StatCard
                  label={`Present ${dayWord}`}
                  value={attendance.present}
                  hint={
                    attendance.scheduled > 0
                      ? `of ${attendance.scheduled} scheduled`
                      : 'No one is scheduled — assign shifts to employees'
                  }
                  icon={<UserCheck />}
                  tone="success"
                />
                <StatCard
                  label={`Absent ${dayWord}`}
                  value={attendance.absent}
                  hint="Scheduled, shift started, no check-in"
                  icon={<UserX />}
                  tone="danger"
                />
                <StatCard
                  label="Late arrivals"
                  value={attendance.late}
                  hint="Checked in after the grace period"
                  icon={<Clock />}
                  tone="warning"
                />
                <StatCard
                  label="On break"
                  value={attendance.onBreak}
                  hint={`${attendance.working} working · ${attendance.completed} finished`}
                  icon={<Coffee />}
                  tone="primary"
                />
              </>
            )}
            {cameras && (
              <StatCard
                label="Online cameras"
                value={
                  <>
                    {cameras.online}
                    <span className="text-lg font-medium text-muted"> / {cameras.total}</span>
                  </>
                }
                hint={
                  cameras.total === 0
                    ? 'No cameras registered yet'
                    : `${cameras.offline + cameras.error} offline or in error`
                }
                icon={<Cctv />}
                tone={cameras.offline + cameras.error > 0 ? 'warning' : 'success'}
                to={can('cameras:read') ? '/cameras' : undefined}
                className={attendance ? 'col-span-2 md:col-span-1' : undefined}
              />
            )}
          </section>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
            {summary.trend && (
              <Section
                title="Attendance trend"
                description="Scheduled employees per day, last 14 days"
                className={cameras ? 'lg:col-span-2' : 'lg:col-span-3'}
              >
                {summary.trend.every((point) => point.present + point.absent === 0) ? (
                  <EmptyState
                    compact
                    title="No attendance recorded in this period"
                    description="The trend fills in once employees are assigned to shifts and start checking in."
                  />
                ) : (
                  <Suspense fallback={<Skeleton className="h-64 w-full" />}>
                    <AttendanceTrendChart points={summary.trend} />
                  </Suspense>
                )}
              </Section>
            )}

            {cameras && (
              <Section
                title="Camera health"
                description="Current status of cameras you can see"
                className={summary.trend ? undefined : 'lg:col-span-3'}
              >
                <CameraHealth cameras={cameras} />
              </Section>
            )}

            {summary.exceptions && (
              <Section
                title="Attendance exceptions"
                description={`Late, absent and flagged records for ${dayWord}`}
                className={summary.recentActivity ? 'lg:col-span-2' : 'lg:col-span-3'}
                action={
                  summary.pendingCorrections !== null && summary.pendingCorrections > 0 ? (
                    <Link to="/attendance/corrections" className="text-xs font-medium text-primary hover:underline">
                      {summary.pendingCorrections} correction request
                      {summary.pendingCorrections === 1 ? '' : 's'} to review
                    </Link>
                  ) : undefined
                }
              >
                <Exceptions summary={summary} />
              </Section>
            )}

            {summary.recentActivity && (
              <Section
                title="Recent activity"
                description="Latest audited actions"
                className={summary.exceptions ? undefined : 'lg:col-span-3'}
                action={
                  <Can permission="audit:read">
                    <Link to="/audit-logs" className="text-xs font-medium text-primary hover:underline">
                      View audit log
                    </Link>
                  </Can>
                }
              >
                <RecentActivity summary={summary} />
              </Section>
            )}
          </div>
        </>
      )}
    </>
  );
}
