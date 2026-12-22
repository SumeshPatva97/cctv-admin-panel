import { useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { Button, DateRangePicker, EmptyState, FilterBar, FilterField, Select, toast } from '@/components/ui';
import { useDepartmentOptions, useEmployeeOptions, useSiteOptions } from '@/hooks/usePickerOptions';
import { downloadFile, getErrorMessage, isApiError } from '@/services/api';
import { Can, usePermissions } from '@/state/auth';
import type { PageMeta, ReportName } from '@/types/api';
import { MAX_REPORT_DAYS, type ExportFilters, type ReportQuery } from './reportFilters';

/** A message the user can act on for a failed export. */
export function exportErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.is('UNPROCESSABLE')) {
      return 'This export is too large (more than 50,000 rows). Shorten the date range or add filters, then try again.';
    }
    if (error.is('RATE_LIMITED')) {
      return error.retryAfterSeconds
        ? `Too many exports in a short time. Try again in ${error.retryAfterSeconds} seconds.`
        : 'Too many exports in a short time. Wait a moment and try again.';
    }
    if (error.is('FORBIDDEN')) return 'Your role does not allow exporting this report.';
  }
  return getErrorMessage(error, 'The export could not be created. Please try again.');
}

export function ExportButton({
  report,
  filters,
  disabled,
}: {
  report: ReportName;
  filters: ExportFilters;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      await downloadFile('/reports/exports', {
        method: 'POST',
        body: { report, filters },
        fallbackFilename: `${report}_${filters.from}_${filters.to}.csv`,
      });
      toast.success('Export downloaded', { description: 'The CSV uses the filters currently applied.' });
    } catch (error) {
      toast.error('Export failed', {
        description: exportErrorMessage(error),
        requestId: isApiError(error) ? error.requestId : null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Can permission="reports:export">
      <Button variant="secondary" leftIcon={<Download />} loading={busy} disabled={disabled} onClick={() => void run()}>
        Export CSV
      </Button>
    </Can>
  );
}

export interface ReportFilterBarProps<T, M extends PageMeta> {
  label: string;
  report: ReportQuery<T, M>;
  /** Which optional filters this report supports. */
  show?: { people?: boolean; site?: boolean };
  /** Extra controls (e.g. the attendance status filter). */
  children?: ReactNode;
}

/** Date range (limited to 92 days) plus the workforce filters shared by the reports. */
export function ReportFilterBar<T, M extends PageMeta>({
  label,
  report,
  show = { people: true, site: true },
  children,
}: ReportFilterBarProps<T, M>) {
  const { can } = usePermissions();
  const canPick = can('employees:read');
  const { list, bounds, today } = report;
  const filters = list.params.filters;
  const employees = useEmployeeOptions({ enabled: canPick && Boolean(show.people) });
  const departments = useDepartmentOptions({ enabled: canPick && Boolean(show.people) });
  const sites = useSiteOptions({ enabled: Boolean(show.site) });

  return (
    <FilterBar label={label} hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
      <DateRangePicker
        label={`Date range (up to ${MAX_REPORT_DAYS} days)`}
        today={today}
        min={bounds.min}
        max={bounds.max}
        value={{ from: filters.from, to: filters.to }}
        onChange={(next) => list.setFilters({ from: next.from, to: next.to })}
      />
      {show.people && canPick && (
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
        </>
      )}
      {show.site && (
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
      )}
      {children}
    </FilterBar>
  );
}

/** Shown instead of the table while the chosen range cannot be queried. */
export function RangeProblem({ message }: { message: string }) {
  return (
    <div role="alert">
      <EmptyState compact title="Adjust the date range" description={message} />
    </div>
  );
}
