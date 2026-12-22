import { scopedListKeys } from '@/features/attendance/shared/api';
import { checkRange, useDefaultRange, type RangeCheck } from '@/features/attendance/shared/useDateRange';
import { useListParams } from '@/hooks/useListParams';
import { useListQuery, type UseListQueryResult } from '@/hooks/useListQuery';
import { addCalendarDays } from '@/lib/datetime';
import { qk } from '@/services/query/queryKeys';
import type { IsoDate, PageMeta, ReportName } from '@/types/api';

/** The API accepts report ranges of at most 92 days (contract §7). */
export const MAX_REPORT_DAYS = 92;

export type ReportFilter = 'from' | 'to' | 'employeeId' | 'departmentId' | 'siteId' | 'status';
const FILTERS: readonly ReportFilter[] = ['from', 'to', 'employeeId', 'departmentId', 'siteId', 'status'];

const PATHS: Record<ReportName, string> = {
  attendance: '/reports/attendance',
  'working-hours': '/reports/working-hours',
  'camera-health': '/reports/camera-health',
};

/**
 * The filters each report understands. The list endpoints ignore anything else, but the export
 * endpoint refuses unknown filter keys (400), so only these are ever sent.
 */
const REPORT_FILTERS: Record<ReportName, readonly ReportFilter[]> = {
  attendance: FILTERS,
  'working-hours': FILTERS,
  'camera-health': ['from', 'to', 'siteId'],
};

export type ExportFilters = { from: IsoDate; to: IsoDate } & Partial<Record<ReportFilter, string>>;

export interface ReportQuery<T, M extends PageMeta = PageMeta> {
  list: UseListQueryResult<T, ReportFilter, M>;
  range: RangeCheck;
  today: IsoDate;
  /** Bounds for the date inputs that keep the range within the 92-day limit. */
  bounds: { min: IsoDate | undefined; max: IsoDate };
  /** The current filters as the export endpoint expects them (empty values removed). */
  exportFilters: ExportFilters;
}

/**
 * A report list bound to URL-synced filters. The 92-day rule is checked first, so a request
 * the API would reject for its range is never sent.
 */
export function useReportQuery<T, M extends PageMeta = PageMeta>(report: ReportName): ReportQuery<T, M> {
  const defaults = useDefaultRange(30);
  const config = {
    filters: FILTERS,
    defaultFilters: { from: defaults.from, to: defaults.to },
    defaultPageSize: 25,
  };
  // Same URL state as the list below; read here only to validate the range up front.
  const { params } = useListParams<ReportFilter>(config);
  const range = checkRange(params.filters.from, params.filters.to, MAX_REPORT_DAYS);

  const list = useListQuery<T, ReportFilter, M>({
    ...config,
    keys: scopedListKeys(qk.reports, report),
    path: PATHS[report],
    enabled: range.error === null,
  });

  const { from, to } = params.filters;
  const latestTo = from ? addCalendarDays(from, MAX_REPORT_DAYS - 1) : defaults.today;
  const bounds = {
    min: to ? addCalendarDays(to, -(MAX_REPORT_DAYS - 1)) : undefined,
    max: latestTo < defaults.today ? latestTo : defaults.today,
  };

  const exportFilters = Object.fromEntries(
    REPORT_FILTERS[report]
      .map((name) => [name, params.filters[name]] as const)
      .filter(([, value]) => value !== ''),
  ) as ExportFilters;

  return { list, range, today: defaults.today, bounds, exportFilters };
}
