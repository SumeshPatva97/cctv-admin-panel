import { useMemo } from 'react';
import { CalendarCheck, ClipboardPen } from 'lucide-react';
import { Link, Route, Routes, useParams } from 'react-router';
import {
  ButtonLink,
  Card,
  DataTable,
  DateRangePicker,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingSkeleton,
  PageHeader,
  Pagination,
  type Column,
} from '@/components/ui';
import { myAttendanceKeys, useAttendanceDay } from '@/features/attendance/shared/api';
import { DayDetail, DayFlags } from '@/features/attendance/shared/DayDetail';
import { checkRange, useDefaultRange } from '@/features/attendance/shared/useDateRange';
import { useListQuery } from '@/hooks/useListQuery';
import { formatDuration } from '@/lib/datetime';
import { NotFoundPage } from '@/routes/pages/NotFoundPage';
import { isApiError } from '@/services/api';
import { useOrgTime } from '@/state/auth';
import type { AttendanceDay } from '@/types/api';

function MyAttendanceListPage() {
  const orgTime = useOrgTime();
  const defaults = useDefaultRange(30);
  const list = useListQuery<AttendanceDay, 'from' | 'to'>({
    keys: myAttendanceKeys,
    path: '/attendance/me',
    filters: ['from', 'to'],
    defaultFilters: { from: defaults.from, to: defaults.to },
    defaultSort: 'localWorkDate:desc',
  });
  const range = checkRange(list.params.filters.from, list.params.filters.to);

  const columns = useMemo<Column<AttendanceDay>[]>(
    () => [
      {
        id: 'date',
        header: 'Date',
        sortField: 'localWorkDate',
        rowHeader: true,
        cell: (day) => (
          <Link to={`/me/attendance/${day.id}`} className="font-medium text-primary hover:underline">
            {orgTime.calendarDate(day.localWorkDate, 'EEE, d MMM yyyy')}
          </Link>
        ),
      },
      {
        id: 'shift',
        header: 'Shift',
        className: 'hidden md:table-cell',
        cell: (day) => day.shift?.name ?? <span className="text-muted">None</span>,
      },
      { id: 'in', header: 'Check-in', cell: (day) => orgTime.time(day.firstCheckInAt) },
      {
        id: 'out',
        header: 'Check-out',
        cell: (day) => (day.status === 'COMPLETED' ? orgTime.time(day.lastCheckOutAt) : '—'),
      },
      {
        id: 'breaks',
        header: 'Breaks',
        align: 'right',
        className: 'hidden sm:table-cell',
        cell: (day) => <span className="tabular-nums">{formatDuration(day.breakSeconds)}</span>,
      },
      {
        id: 'net',
        header: 'Worked',
        sortField: 'netWorkSeconds',
        align: 'right',
        cell: (day) => <span className="font-medium tabular-nums">{formatDuration(day.netWorkSeconds)}</span>,
      },
      { id: 'flags', header: 'Notes', cell: (day) => <DayFlags day={day} /> },
    ],
    [orgTime],
  );

  return (
    <>
      <PageHeader
        title="My Attendance"
        description="Your recorded work days. Open a day to see its sessions, breaks and history."
        actions={
          <ButtonLink to="/me/corrections/new" variant="secondary" leftIcon={<ClipboardPen />}>
            Request a correction
          </ButtonLink>
        }
      />
      <Card>
        <FilterBar label="Filter my attendance" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <DateRangePicker
            label="Date range"
            today={defaults.today}
            max={defaults.today}
            value={{ from: list.params.filters.from, to: list.params.filters.to }}
            onChange={(next) => list.setFilters({ from: next.from, to: next.to })}
          />
        </FilterBar>
        {range.error ? (
          <EmptyState compact title="Choose a date range" description={range.error} />
        ) : (
          <>
            <DataTable
              caption="My attendance days"
              columns={columns}
              rows={list.rows}
              rowKey={(day) => day.id}
              isLoading={list.isInitialLoading}
              isFetching={list.isRefreshing}
              error={list.query.error}
              onRetry={() => void list.query.refetch()}
              sort={list.params.sort}
              onSortChange={list.setSort}
              empty={
                <EmptyState
                  compact
                  icon={<CalendarCheck />}
                  title="No attendance in this period"
                  description="Days appear here after you check in. Try a wider date range."
                />
              }
            />
            <Pagination label="My attendance" meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
          </>
        )}
      </Card>
    </>
  );
}

function MyAttendanceDayPage() {
  const { attendanceId } = useParams();
  const orgTime = useOrgTime();
  const query = useAttendanceDay(attendanceId);
  const back = { to: '/me/attendance', label: 'My attendance' };

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Attendance day" back={back} />
        <Card className="p-5">
          <LoadingSkeleton lines={6} label="Loading attendance day" />
        </Card>
      </>
    );
  }
  if (query.isError) {
    if (isApiError(query.error) && query.error.is('NOT_FOUND')) {
      return (
        <NotFoundPage
          title="Attendance day not found"
          description="This record does not exist or is not yours."
          backTo="/me/attendance"
          backLabel="Back to my attendance"
        />
      );
    }
    return (
      <>
        <PageHeader title="Attendance day" back={back} />
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      </>
    );
  }

  const day = query.data;
  const title = orgTime.calendarDate(day.localWorkDate, 'EEEE, d MMMM yyyy');
  return (
    <>
      <PageHeader
        title={title}
        back={back}
        description="If something is wrong, request a correction — a manager will review it."
        actions={
          <ButtonLink to={`/me/corrections/new?date=${day.localWorkDate}`} leftIcon={<ClipboardPen />}>
            Request a correction
          </ButtonLink>
        }
      />
      <DayDetail day={day} />
    </>
  );
}

/** Feature root, mounted at `/me/attendance/*`. */
export default function MyAttendanceFeature() {
  return (
    <Routes>
      <Route index element={<MyAttendanceListPage />} />
      <Route path=":attendanceId" element={<MyAttendanceDayPage />} />
      <Route
        path="*"
        element={<NotFoundPage backTo="/me/attendance" backLabel="Back to my attendance" />}
      />
    </Routes>
  );
}
