import { useMemo } from 'react';
import { BarChart3, Cctv, Clock, UserCheck, UserX } from 'lucide-react';
import { Link } from 'react-router';
import {
  Card,
  DataTable,
  EmptyState,
  EntityStatusBadge,
  FilterField,
  Pagination,
  Select,
  StatCard,
  StatusBadge,
  type Column,
} from '@/components/ui';
import { formatDuration } from '@/lib/datetime';
import { useOrgTime, usePermissions } from '@/state/auth';
import type {
  AttendanceReportMeta,
  AttendanceReportRow,
  CameraHealthReportRow,
  WorkingHoursReportRow,
} from '@/types/api';
import { useReportQuery } from './reportFilters';
import { ExportButton, RangeProblem, ReportFilterBar } from './ReportParts';

const STATUS_OPTIONS = [
  { value: '', label: 'Any status' },
  { value: 'PRESENT', label: 'Present (on time)' },
  { value: 'LATE', label: 'Late' },
  { value: 'ABSENT', label: 'Absent' },
];

const hours = (seconds: number) => <span className="tabular-nums">{formatDuration(seconds)}</span>;

/* ------------------------------------------------------------------ */
/* Attendance report                                                    */
/* ------------------------------------------------------------------ */

export function AttendanceReport() {
  const orgTime = useOrgTime();
  const { can } = usePermissions();
  const report = useReportQuery<AttendanceReportRow, AttendanceReportMeta>('attendance');
  const { list, range } = report;
  const summary = list.meta?.summary;
  const canOpenEmployee = can('employees:read');

  const columns = useMemo<Column<AttendanceReportRow>[]>(
    () => [
      {
        id: 'date',
        header: 'Date',
        cell: (row) => <span className="whitespace-nowrap">{orgTime.calendarDate(row.localWorkDate, 'EEE, d MMM')}</span>,
      },
      {
        id: 'employee',
        header: 'Employee',
        rowHeader: true,
        cell: (row) => (
          <div>
            {canOpenEmployee ? (
              <Link to={`/employees/${row.employeeId}`} className="text-primary hover:underline">
                {row.employeeName}
              </Link>
            ) : (
              row.employeeName
            )}
            <p className="text-xs font-normal text-muted">
              <span className="font-mono">{row.employeeCode}</span>
              {row.departmentName ? ` · ${row.departmentName}` : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'shift',
        header: 'Shift',
        className: 'hidden lg:table-cell',
        cell: (row) => row.shiftName ?? <span className="text-muted">None</span>,
      },
      {
        id: 'status',
        header: 'Status',
        cell: (row) => (
          <span className="flex flex-wrap items-center gap-1">
            <EntityStatusBadge status={row.status} />
            {row.hasAdjustments && <StatusBadge tone="info">Adjusted</StatusBadge>}
          </span>
        ),
      },
      { id: 'in', header: 'In', cell: (row) => orgTime.time(row.firstCheckInAt) },
      { id: 'out', header: 'Out', cell: (row) => orgTime.time(row.lastCheckOutAt) },
      {
        id: 'late',
        header: 'Late by',
        align: 'right',
        className: 'hidden md:table-cell',
        cell: (row) => (row.status === 'LATE' ? `${row.lateMinutes} min` : '—'),
      },
      {
        id: 'breaks',
        header: 'Breaks',
        align: 'right',
        className: 'hidden md:table-cell',
        cell: (row) => hours(row.breakSeconds),
      },
      { id: 'net', header: 'Worked', align: 'right', cell: (row) => <strong className="font-medium">{hours(row.netWorkSeconds)}</strong> },
    ],
    [orgTime, canOpenEmployee],
  );

  return (
    <>
      {!range.error && (
        <section aria-label="Attendance summary" className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label="Present"
            value={summary?.present ?? ''}
            hint="Days with attendance, including late"
            icon={<UserCheck />}
            tone="success"
            loading={!summary}
          />
          <StatCard label="Late" value={summary?.late ?? ''} hint="Of the present days" icon={<Clock />} tone="warning" loading={!summary} />
          <StatCard label="Absent" value={summary?.absent ?? ''} hint="Scheduled, no check-in" icon={<UserX />} tone="danger" loading={!summary} />
          <StatCard
            label="Total worked"
            value={summary ? formatDuration(summary.totalNetWorkSeconds) : ''}
            hint="Net of unpaid breaks"
            icon={<BarChart3 />}
            loading={!summary}
          />
        </section>
      )}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-text">Attendance by day</h2>
          <ExportButton report="attendance" filters={report.exportFilters} disabled={Boolean(range.error)} />
        </div>
        <ReportFilterBar label="Filter the attendance report" report={report}>
          <FilterField label="Status" className="md:w-44">
            {({ id }) => (
              <Select
                id={id}
                value={list.params.filters.status}
                onValueChange={(value) => list.setFilter('status', value)}
                options={STATUS_OPTIONS}
              />
            )}
          </FilterField>
        </ReportFilterBar>
        {range.error ? (
          <RangeProblem message={range.error} />
        ) : (
          <>
            <DataTable
              caption="Attendance report"
              columns={columns}
              rows={list.rows}
              rowKey={(row) => `${row.employeeId}-${row.localWorkDate}`}
              isLoading={list.isInitialLoading}
              isFetching={list.isRefreshing}
              error={list.query.error}
              onRetry={() => void list.query.refetch()}
              empty={
                <EmptyState
                  compact
                  icon={<BarChart3 />}
                  title="No rows for these filters"
                  description="Nobody was scheduled or checked in for this selection. Try a wider range."
                />
              }
            />
            <Pagination
              label="Attendance report"
              meta={list.meta}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
              pageSizeOptions={[25, 50, 100]}
            />
          </>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Working-hours report (also the admin "Working Hours" page)           */
/* ------------------------------------------------------------------ */

export function WorkingHoursReport() {
  const { can } = usePermissions();
  const report = useReportQuery<WorkingHoursReportRow>('working-hours');
  const { list, range } = report;
  const canOpenEmployee = can('employees:read');

  const columns = useMemo<Column<WorkingHoursReportRow>[]>(
    () => [
      {
        id: 'employee',
        header: 'Employee',
        rowHeader: true,
        cell: (row) => (
          <div>
            {canOpenEmployee ? (
              <Link to={`/employees/${row.employeeId}`} className="text-primary hover:underline">
                {row.employeeName}
              </Link>
            ) : (
              row.employeeName
            )}
            <p className="text-xs font-normal text-muted">
              <span className="font-mono">{row.employeeCode}</span>
              {row.departmentName ? ` · ${row.departmentName}` : ''}
            </p>
          </div>
        ),
      },
      { id: 'scheduledDays', header: 'Scheduled days', align: 'right', className: 'hidden md:table-cell', cell: (row) => row.daysScheduled },
      { id: 'worked', header: 'Days worked', align: 'right', cell: (row) => row.daysWorked },
      {
        id: 'absent',
        header: 'Absent',
        align: 'right',
        cell: (row) => (row.daysAbsent > 0 ? <StatusBadge tone="danger">{row.daysAbsent} absent</StatusBadge> : '0'),
      },
      {
        id: 'late',
        header: 'Late days',
        align: 'right',
        className: 'hidden sm:table-cell',
        cell: (row) => (row.lateDays > 0 ? <StatusBadge tone="warning">{row.lateDays} late</StatusBadge> : '0'),
      },
      { id: 'net', header: 'Worked', align: 'right', cell: (row) => <strong className="font-medium">{hours(row.netWorkSeconds)}</strong> },
      { id: 'scheduled', header: 'Scheduled', align: 'right', className: 'hidden md:table-cell', cell: (row) => hours(row.scheduledSeconds) },
      { id: 'overtime', header: 'Overtime', align: 'right', className: 'hidden lg:table-cell', cell: (row) => hours(row.overtimeSeconds) },
      { id: 'breaks', header: 'Breaks', align: 'right', className: 'hidden xl:table-cell', cell: (row) => hours(row.breakSeconds) },
      { id: 'average', header: 'Average / day', align: 'right', className: 'hidden lg:table-cell', cell: (row) => hours(row.averageNetSecondsPerDay) },
    ],
    [canOpenEmployee],
  );

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-text">Working hours by employee</h2>
        <ExportButton report="working-hours" filters={report.exportFilters} disabled={Boolean(range.error)} />
      </div>
      <ReportFilterBar label="Filter the working-hours report" report={report} />
      {range.error ? (
        <RangeProblem message={range.error} />
      ) : (
        <>
          <DataTable
            caption="Working hours report"
            columns={columns}
            rows={list.rows}
            rowKey={(row) => row.employeeId}
            isLoading={list.isInitialLoading}
            isFetching={list.isRefreshing}
            error={list.query.error}
            onRetry={() => void list.query.refetch()}
            empty={
              <EmptyState
                compact
                icon={<Clock />}
                title="No working hours for these filters"
                description="Nobody was scheduled or checked in for this selection."
              />
            }
          />
          <Pagination
            label="Working hours report"
            meta={list.meta}
            onPageChange={list.setPage}
            onPageSizeChange={list.setPageSize}
            pageSizeOptions={[25, 50, 100]}
          />
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Camera-health report                                                 */
/* ------------------------------------------------------------------ */

export function CameraHealthReport() {
  const orgTime = useOrgTime();
  const report = useReportQuery<CameraHealthReportRow>('camera-health');
  const { list, range } = report;

  const columns = useMemo<Column<CameraHealthReportRow>[]>(
    () => [
      { id: 'camera', header: 'Camera', rowHeader: true, cell: (row) => row.cameraName },
      { id: 'site', header: 'Site', cell: (row) => row.siteName },
      { id: 'status', header: 'Status now', cell: (row) => <EntityStatusBadge status={row.status} /> },
      {
        id: 'uptime',
        header: 'Uptime',
        align: 'right',
        // `uptimePercent` is null while the camera has no health checks in the period.
        cell: (row) =>
          row.uptimePercent === null ? (
            '—'
          ) : (
            <strong className="font-medium tabular-nums">{row.uptimePercent.toFixed(1)}%</strong>
          ),
      },
      {
        id: 'checks',
        header: 'Health checks',
        className: 'hidden md:table-cell',
        cell: (row) =>
          row.checks === 0 ? (
            <span className="text-muted">None yet</span>
          ) : (
            <span className="tabular-nums">
              {row.onlineChecks} online · {row.offlineChecks} offline · {row.errorChecks} error
            </span>
          ),
      },
      { id: 'lastCheck', header: 'Last check', className: 'hidden lg:table-cell', cell: (row) => orgTime.dateTime(row.lastHealthCheckAt) },
      { id: 'lastOnline', header: 'Last online', className: 'hidden lg:table-cell', cell: (row) => orgTime.dateTime(row.lastOnlineAt) },
    ],
    [orgTime],
  );

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-text">Camera health</h2>
        <ExportButton report="camera-health" filters={report.exportFilters} disabled={Boolean(range.error)} />
      </div>
      <ReportFilterBar label="Filter the camera-health report" report={report} show={{ site: true }} />
      {range.error ? (
        <RangeProblem message={range.error} />
      ) : (
        <>
          <DataTable
            caption="Camera health report"
            columns={columns}
            rows={list.rows}
            rowKey={(row) => row.cameraId}
            isLoading={list.isInitialLoading}
            isFetching={list.isRefreshing}
            error={list.query.error}
            onRetry={() => void list.query.refetch()}
            empty={
              <EmptyState
                compact
                icon={<Cctv />}
                title="No cameras for these filters"
                description="Health checks appear here once cameras are registered."
              />
            }
          />
          <Pagination label="Camera health report" meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
        </>
      )}
    </Card>
  );
}
