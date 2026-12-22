import { formatInTimeZone } from 'date-fns-tz';
import { http, HttpResponse } from 'msw';
import { calendarDaysBetween } from '@/lib/datetime';
import type {
  AttendanceReportRow,
  AttendanceReportSummary,
  CameraHealthReportRow,
  ReportName,
  WorkingHoursReportRow,
} from '@/types/api';
import { presenceRows } from '../attendance-engine';
import { recordAudit } from '../db/seeds/audit';
import { mockClock } from '../db/seeds/attendance';
import { SITE_IDS } from '../db/ids';
import { getOrganization, sites, type UserRow } from '../db/seeds/identity';
import { departments, employees } from '../db/seeds/workforce';
import { apiUrl, errors, paginate, route } from '../http';
import { employeeScope } from '../scope';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 92;
const MAX_EXPORT_ROWS = 50_000;

type Filters = Record<string, string | undefined>;

function requireRange(filters: Filters): { from: string; to: string } {
  const details = [];
  const from = filters.from?.slice(0, 10);
  const to = filters.to?.slice(0, 10);
  if (!from || !DATE.test(from)) details.push({ path: 'from', message: 'Required (YYYY-MM-DD)' });
  if (!to || !DATE.test(to)) details.push({ path: 'to', message: 'Required (YYYY-MM-DD)' });
  if (details.length > 0) throw errors.validation(details);
  if (from! > to!) throw errors.validation([{ path: 'to', message: 'Must not be before "from"' }]);
  if (calendarDaysBetween(from!, to!) + 1 > MAX_RANGE_DAYS) {
    throw errors.validation([
      { path: 'to', message: `The date range cannot be longer than ${MAX_RANGE_DAYS} days` },
    ]);
  }
  return { from: from!, to: to! };
}

function scopedEmployees(user: UserRow, filters: Filters) {
  const inScope = employeeScope(user, 'reports:view');
  return employees.filter(
    (employee) =>
      inScope(employee) &&
      (!filters.employeeId || employee.id === filters.employeeId) &&
      (!filters.departmentId || employee.departmentId === filters.departmentId) &&
      (!filters.siteId || employee.siteId === filters.siteId),
  );
}

function attendanceReport(user: UserRow, filters: Filters) {
  const { from, to } = requireRange(filters);
  if (filters.status && !['PRESENT', 'LATE', 'ABSENT'].includes(filters.status)) {
    throw errors.validation([{ path: 'status', message: 'Must be one of: PRESENT, LATE, ABSENT' }]);
  }
  const rows: AttendanceReportRow[] = presenceRows(scopedEmployees(user, filters), from, to)
    .filter((row) => !filters.status || row.status === filters.status)
    .map((row) => ({
      localWorkDate: row.date,
      employeeId: row.employee.id,
      employeeCode: row.employee.employeeCode,
      employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
      departmentName: departments.get(row.employee.departmentId)?.name ?? null,
      shiftName: row.shift?.name ?? null,
      status: row.status,
      firstCheckInAt: row.day?.firstCheckInAt ?? null,
      lastCheckOutAt: row.day?.lastCheckOutAt ?? null,
      lateMinutes: row.day?.lateMinutes ?? 0,
      grossWorkSeconds: row.day?.grossWorkSeconds ?? 0,
      breakSeconds: row.day?.breakSeconds ?? 0,
      netWorkSeconds: row.day?.netWorkSeconds ?? 0,
      hasAdjustments: row.day?.hasAdjustments ?? false,
    }))
    .sort(
      (a, b) =>
        b.localWorkDate.localeCompare(a.localWorkDate) || a.employeeCode.localeCompare(b.employeeCode),
    );

  // Summary over the whole filtered set: `present` counts every row with attendance
  // (on time, late or still in progress); `late` is the late subset.
  const summary: AttendanceReportSummary = {
    present: rows.filter((row) => row.status !== 'ABSENT').length,
    late: rows.filter((row) => row.status === 'LATE').length,
    absent: rows.filter((row) => row.status === 'ABSENT').length,
    totalNetWorkSeconds: rows.reduce((total, row) => total + row.netWorkSeconds, 0),
  };
  return { rows, summary };
}

function workingHoursReport(user: UserRow, filters: Filters): WorkingHoursReportRow[] {
  const { from, to } = requireRange(filters);
  const scoped = scopedEmployees(user, filters);
  const byEmployee = new Map<string, WorkingHoursReportRow>();
  for (const employee of scoped) {
    byEmployee.set(employee.id, {
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: `${employee.firstName} ${employee.lastName}`,
      departmentName: departments.get(employee.departmentId)?.name ?? null,
      daysScheduled: 0,
      daysWorked: 0,
      daysAbsent: 0,
      lateDays: 0,
      grossWorkSeconds: 0,
      breakSeconds: 0,
      netWorkSeconds: 0,
      scheduledSeconds: 0,
      overtimeSeconds: 0,
      averageNetSecondsPerDay: 0,
    });
  }
  for (const row of presenceRows(scoped, from, to)) {
    const total = byEmployee.get(row.employee.id)!;
    if (row.shift) {
      total.daysScheduled += 1;
      total.scheduledSeconds += row.shift.scheduledMinutes * 60;
    }
    if (row.status === 'ABSENT') {
      total.daysAbsent += 1;
      continue;
    }
    total.daysWorked += 1;
    if (row.day?.isLate) total.lateDays += 1;
    total.grossWorkSeconds += row.day?.grossWorkSeconds ?? 0;
    total.breakSeconds += row.day?.breakSeconds ?? 0;
    total.netWorkSeconds += row.day?.netWorkSeconds ?? 0;
    // Overtime: net time beyond the scheduled length of that day's shift.
    total.overtimeSeconds += Math.max(
      0,
      (row.day?.netWorkSeconds ?? 0) - (row.shift?.scheduledMinutes ?? 0) * 60,
    );
  }
  return [...byEmployee.values()]
    .filter((row) => row.daysScheduled > 0 || row.daysWorked > 0)
    .map((row) => ({
      ...row,
      averageNetSecondsPerDay: row.daysWorked > 0 ? Math.round(row.netWorkSeconds / row.daysWorked) : 0,
    }))
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
}

/**
 * Camera health is owned by the cameras feature; until its mock data is wired in here, the
 * report uses a small synthetic set that matches the dashboard's camera summary.
 */
function cameraHealthReport(filters: Filters): CameraHealthReportRow[] {
  requireRange(filters);
  const now = mockClock.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const camera = (
    n: number,
    cameraName: string,
    siteId: string,
    status: CameraHealthReportRow['status'],
    uptimePercent: number,
  ): CameraHealthReportRow & { siteId: string } => {
    const checks = 288;
    const onlineChecks = Math.round((checks * uptimePercent) / 100);
    const errorChecks = status === 'ERROR' ? 6 : 0;
    return {
      cameraId: `00000000-0000-4000-800b-${String(n).padStart(12, '0')}`,
      cameraName,
      siteId,
      siteName: sites.get(siteId)?.name ?? 'Unknown site',
      status,
      checks: status === 'PENDING' ? 0 : checks,
      onlineChecks: status === 'PENDING' ? 0 : onlineChecks,
      offlineChecks: status === 'PENDING' ? 0 : checks - onlineChecks - errorChecks,
      errorChecks,
      uptimePercent: status === 'PENDING' ? 0 : uptimePercent,
      lastHealthCheckAt: status === 'PENDING' ? null : ago(3 + n),
      lastOnlineAt: status === 'PENDING' ? null : status === 'OFFLINE' ? ago(190) : ago(3 + n),
    };
  };
  return [
    camera(1, 'Main Entrance', SITE_IDS.headOffice, 'ONLINE', 99.7),
    camera(2, 'Reception', SITE_IDS.headOffice, 'ONLINE', 99.3),
    camera(3, 'Server Room', SITE_IDS.headOffice, 'ONLINE', 100),
    camera(4, 'Car Park', SITE_IDS.headOffice, 'OFFLINE', 82.6),
    camera(5, 'Loading Bay', SITE_IDS.warehouse, 'ONLINE', 97.9),
    camera(6, 'Warehouse Aisle 1', SITE_IDS.warehouse, 'ONLINE', 98.6),
    camera(7, 'Warehouse Gate', SITE_IDS.warehouse, 'ONLINE', 96.2),
    camera(8, 'Dispatch Office', SITE_IDS.warehouse, 'PENDING', 0),
  ]
    .filter((row) => !filters.siteId || row.siteId === filters.siteId)
    .map(({ siteId: _siteId, ...row }) => row);
}

/* ---- CSV ---- */

/** Quote a cell and neutralise spreadsheet formulas (=, +, -, @ prefixes). */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** UTF-8 byte order mark, so spreadsheet applications detect the encoding. */
const BOM = String.fromCharCode(0xfeff);

function toCsv(headers: readonly string[], rows: readonly unknown[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(','));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/* The same columns, headers and cell formats as the API's export. */

/** `127:25` */
const hm = (seconds: number): string => {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
};
/** Wall-clock time in the organization timezone (named in the column header). */
const localStamp = (value: string | null, zone: string): string =>
  value ? formatInTimeZone(value, zone, 'yyyy-MM-dd HH:mm') : '';

function attendanceCsv(rows: readonly AttendanceReportRow[], zone: string): string {
  return toCsv(
    [
      'Date',
      'Employee code',
      'Employee',
      'Department',
      'Shift',
      'Status',
      `First check-in (${zone})`,
      `Last check-out (${zone})`,
      'Late (min)',
      'Gross work (h:mm)',
      'Breaks (h:mm)',
      'Net work (h:mm)',
      'Adjusted',
    ],
    rows.map((row) => [
      row.localWorkDate,
      row.employeeCode,
      row.employeeName,
      row.departmentName,
      row.shiftName,
      row.status,
      localStamp(row.firstCheckInAt, zone),
      localStamp(row.lastCheckOutAt, zone),
      row.lateMinutes,
      hm(row.grossWorkSeconds),
      hm(row.breakSeconds),
      hm(row.netWorkSeconds),
      row.hasAdjustments ? 'Yes' : 'No',
    ]),
  );
}

function workingHoursCsv(rows: readonly WorkingHoursReportRow[]): string {
  return toCsv(
    [
      'Employee code',
      'Employee',
      'Department',
      'Days scheduled',
      'Days worked',
      'Days absent',
      'Late days',
      'Gross work (h:mm)',
      'Breaks (h:mm)',
      'Net work (h:mm)',
      'Scheduled (h:mm)',
      'Overtime (h:mm)',
      'Average net per day (h:mm)',
    ],
    rows.map((row) => [
      row.employeeCode,
      row.employeeName,
      row.departmentName,
      row.daysScheduled,
      row.daysWorked,
      row.daysAbsent,
      row.lateDays,
      hm(row.grossWorkSeconds),
      hm(row.breakSeconds),
      hm(row.netWorkSeconds),
      hm(row.scheduledSeconds),
      hm(row.overtimeSeconds),
      hm(row.averageNetSecondsPerDay),
    ]),
  );
}

function cameraHealthCsv(rows: readonly CameraHealthReportRow[], zone: string): string {
  return toCsv(
    [
      'Camera',
      'Site',
      'Status',
      'Checks',
      'Online checks',
      'Offline checks',
      'Error checks',
      'Uptime (%)',
      `Last health check (${zone})`,
      `Last online (${zone})`,
    ],
    rows.map((row) => [
      row.cameraName,
      row.siteName,
      row.status,
      row.checks,
      row.onlineChecks,
      row.offlineChecks,
      row.errorChecks,
      row.uptimePercent,
      localStamp(row.lastHealthCheckAt, zone),
      localStamp(row.lastOnlineAt, zone),
    ]),
  );
}

export const handlers = [
  http.get(
    apiUrl('/reports/attendance'),
    route({ anyOf: ['reports:view'] }, ({ query, user }) => {
      const { rows, summary } = attendanceReport(user, Object.fromEntries(query));
      const paging = new URLSearchParams(query);
      paging.delete('sort');
      return paginate(rows, paging, { meta: { summary } });
    }),
  ),

  http.get(
    apiUrl('/reports/working-hours'),
    route({ anyOf: ['reports:view'] }, ({ query, user }) => {
      const paging = new URLSearchParams(query);
      paging.delete('sort');
      return paginate(workingHoursReport(user, Object.fromEntries(query)), paging);
    }),
  ),

  http.get(
    apiUrl('/reports/camera-health'),
    route({ anyOf: ['reports:view'] }, ({ query, permissions }) => {
      if (!permissions.includes('cameras:read')) throw errors.forbidden();
      const paging = new URLSearchParams(query);
      paging.delete('sort');
      return paginate(cameraHealthReport(Object.fromEntries(query)), paging);
    }),
  ),

  http.post(
    apiUrl('/reports/exports'),
    route({ anyOf: ['reports:export'] }, ({ body, user, permissions, requestId }) => {
      const report = body.report as ReportName;
      const filters = (body.filters ?? {}) as Filters;
      const zone = getOrganization().timezone;
      let rows: object[];
      let csv: string;
      if (report === 'attendance') {
        const attendance = attendanceReport(user, filters).rows;
        rows = attendance;
        csv = attendanceCsv(attendance, zone);
      } else if (report === 'working-hours') {
        const hours = workingHoursReport(user, filters);
        rows = hours;
        csv = workingHoursCsv(hours);
      } else if (report === 'camera-health') {
        if (!permissions.includes('cameras:read')) throw errors.forbidden();
        const health = cameraHealthReport(filters);
        rows = health;
        csv = cameraHealthCsv(health, zone);
      } else {
        throw errors.validation([
          { path: 'report', message: 'Must be one of: attendance, working-hours, camera-health' },
        ]);
      }
      if (rows.length > MAX_EXPORT_ROWS) {
        throw errors.unprocessable(
          `This export has more than ${MAX_EXPORT_ROWS.toLocaleString('en')} rows. Narrow the filters and try again.`,
        );
      }
      recordAudit(user, 'report.exported', 'report', null, { report, rows: rows.length, filters }, requestId);
      return new HttpResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${report}_${filters.from}_${filters.to}.csv"`,
          'X-Request-Id': requestId,
        },
      });
    }),
  ),
];
