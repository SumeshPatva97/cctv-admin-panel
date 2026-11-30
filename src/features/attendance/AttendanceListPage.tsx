import { useMemo } from 'react';
import { CalendarCheck } from 'lucide-react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  DataTable,
  DateRangePicker,
  EmptyState,
  FilterBar,
  FilterField,
  Pagination,
  SearchInput,
  Select,
  type Column,
} from '@/components/ui';
import { useListQuery } from '@/hooks/useListQuery';
import { useDepartmentOptions, useEmployeeOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { formatDuration } from '@/lib/datetime';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime, usePermissions } from '@/state/auth';
import type { AttendanceDay } from '@/types/api';
import { scopedListKeys } from './shared/api';
import { DayFlags } from './shared/DayDetail';
import { checkRange, useDefaultRange } from './shared/useDateRange';

type Filter = 'from' | 'to' | 'employeeId' | 'departmentId' | 'siteId' | 'status' | 'isLate' | 'flagged';

const adminAttendanceKeys = scopedListKeys(qk.attendance, 'admin');

const STATUS_OPTIONS = [
  { value: '', label: 'Any status' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' },
];
const LATE_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'true', label: 'Late only' },
  { value: 'false', label: 'On time only' },
];
const FLAGGED_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'true', label: 'Flagged only' },
  { value: 'false', label: 'Not flagged' },
];

/** `/attendance` — attendance days of everyone in the caller's data scope. */
export function AttendanceListPage() {
  const orgTime = useOrgTime();
  const { can } = usePermissions();
  const defaults = useDefaultRange(7);
  const canPickEmployees = can('employees:read');

  const list = useListQuery<AttendanceDay, Filter>({
    keys: adminAttendanceKeys,
    path: '/attendance',
    filters: ['from', 'to', 'employeeId', 'departmentId', 'siteId', 'status', 'isLate', 'flagged'],
    defaultFilters: { from: defaults.from, to: defaults.to },
    defaultSort: 'localWorkDate:desc',
    defaultPageSize: 25,
  });
  const filters = list.params.filters;
  const range = checkRange(filters.from, filters.to);

  const employees = useEmployeeOptions({ enabled: canPickEmployees });
  const departments = useDepartmentOptions({ enabled: canPickEmployees });
  const sites = useSiteOptions({ enabled: canPickEmployees });

  const columns = useMemo<Column<AttendanceDay>[]>(
    () => [
      {
        id: 'date',
        header: 'Date',
        sortField: 'localWorkDate',
        cell: (day) => (
          <Link to={`/attendance/days/${day.id}`} className="font-medium whitespace-nowrap text-primary hover:underline">
            {orgTime.calendarDate(day.localWorkDate, 'EEE, d MMM')}
          </Link>
        ),
      },
      {
        id: 'employee',
        header: 'Employee',
        rowHeader: true,
        cell: (day) => (
          <div className="min-w-0">
            <span>
              {day.employee.firstName} {day.employee.lastName}
            </span>
            <p className="text-xs font-normal text-muted">
              <span className="font-mono">{day.employee.employeeCode}</span>
              {day.employee.departmentName ? ` · ${day.employee.departmentName}` : ''}
            </p>
          </div>
        ),
      },
      {
        id: 'shift',
        header: 'Shift',
        className: 'hidden lg:table-cell',
        cell: (day) => day.shift?.name ?? <span className="text-muted">None</span>,
      },
      { id: 'in', header: 'In', cell: (day) => orgTime.time(day.firstCheckInAt) },
      { id: 'out', header: 'Out', cell: (day) => (day.status === 'COMPLETED' ? orgTime.time(day.lastCheckOutAt) : '—') },
      {
        id: 'breaks',
        header: 'Breaks',
        align: 'right',
        className: 'hidden md:table-cell',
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
    <Card>
      <FilterBar label="Filter attendance" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
        <DateRangePicker
          label="Date range"
          today={defaults.today}
          max={defaults.today}
          value={{ from: filters.from, to: filters.to }}
          onChange={(next) => list.setFilters({ from: next.from, to: next.to })}
        />
        <SearchInput label="Search" placeholder="Employee name or code" value={list.params.q} onChange={list.setSearch} />
        {canPickEmployees && (
          <>
            <FilterField label="Employee" className="md:w-56">
              {({ id }) => (
                <Select
                  id={id}
                  value={filters.employeeId}
                  onValueChange={(value) => list.setFilter('employeeId', value)}
                  options={[{ value: '', label: 'All employees' }, ...employees.options]}
                />
              )}
            </FilterField>
            <FilterField label="Department">
              {({ id }) => (
                <Select
                  id={id}
                  value={filters.departmentId}
                  onValueChange={(value) => list.setFilter('departmentId', value)}
                  options={[{ value: '', label: 'All departments' }, ...departments.options]}
                />
              )}
            </FilterField>
            <FilterField label="Site">
              {({ id }) => (
                <Select
                  id={id}
                  value={filters.siteId}
                  onValueChange={(value) => list.setFilter('siteId', value)}
                  options={[{ value: '', label: 'All sites' }, ...sites.options]}
                />
              )}
            </FilterField>
          </>
        )}
        <FilterField label="Status" className="md:w-36">
          {({ id }) => (
            <Select
              id={id}
              value={filters.status}
              onValueChange={(value) => list.setFilter('status', value)}
              options={STATUS_OPTIONS}
            />
          )}
        </FilterField>
        <FilterField label="Lateness" className="md:w-36">
          {({ id }) => (
            <Select
              id={id}
              value={filters.isLate}
              onValueChange={(value) => list.setFilter('isLate', value)}
              options={LATE_OPTIONS}
            />
          )}
        </FilterField>
        <FilterField label="Flagged" className="md:w-36">
          {({ id }) => (
            <Select
              id={id}
              value={filters.flagged}
              onValueChange={(value) => list.setFilter('flagged', value)}
              options={FLAGGED_OPTIONS}
            />
          )}
        </FilterField>
      </FilterBar>

      {range.error ? (
        <EmptyState compact title="Choose a date range" description={range.error} />
      ) : (
        <>
          <DataTable
            caption="Attendance days"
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
                title="No attendance matches these filters"
                description="Only days on which someone checked in are listed. Absences are in Reports."
                action={
                  list.hasActiveFilters ? (
                    <Button variant="secondary" size="sm" onClick={list.reset}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            }
          />
          <Pagination
            label="Attendance"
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
