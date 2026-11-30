import { http } from 'msw';
import { addCalendarDays } from '@/lib/datetime';
import type { DashboardCameras, DashboardException, DashboardSummary } from '@/types/api';
import { auditLogs, serializeAudit } from '../db/seeds/audit';
import { getOrganization } from '../db/seeds/identity';
import { assignmentOn, employees, mockToday, shifts, type EmployeeRow } from '../db/seeds/workforce';
import { nowIso } from '../db/store';
import { Validator, apiUrl, ok, route } from '../http';
import { employeeScope } from '../scope';

/**
 * Dashboard mock. Attendance and camera modules are not mocked in Phase A, so today's
 * figures are derived deterministically from the seeded employees and shift assignments
 * (synthetic, but internally consistent: present + absent = scheduled).
 * Replace `attendanceBucket` / `CAMERA_SUMMARY` with real mock data when those features land.
 */

const CAMERA_SUMMARY: DashboardCameras = {
  total: 8,
  online: 6,
  offline: 1,
  error: 0,
  disabled: 0,
  pending: 1,
};

type Bucket = 'ABSENT' | 'LATE' | 'ON_BREAK' | 'COMPLETED' | 'WORKING';

function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

function employeeNumber(employee: EmployeeRow): number {
  return Number(employee.employeeCode.replace(/\D/g, '')) || employee.employeeCode.length;
}

function scheduledOn(employee: EmployeeRow, date: string) {
  if (employee.status !== 'ACTIVE') return null;
  const assignment = assignmentOn(employee.id, date);
  const shift = assignment ? shifts.get(assignment.shiftId) : undefined;
  return shift && shift.workDays.includes(isoWeekday(date)) ? shift : null;
}

function attendanceBucket(employee: EmployeeRow, date: string): Bucket {
  const value = (employeeNumber(employee) * 7 + dayNumber(date) * 3) % 12;
  if (value === 0) return 'ABSENT';
  if (value === 1 || value === 2) return 'LATE';
  if (value === 3) return 'ON_BREAK';
  if (value === 4) return 'COMPLETED';
  return 'WORKING';
}

export const handlers = [
  http.get(
    apiUrl('/dashboard/summary'),
    route({ anyOf: ['dashboard:view'] }, ({ query, user, permissions }) => {
      const validator = new Validator(Object.fromEntries(query));
      const requested = validator.date('date');
      validator.assert();

      const today = mockToday();
      const date = requested ?? today;
      const canAttendance = permissions.includes('attendance:read');
      const scoped = employees.filter(employeeScope(user, 'attendance:read'));

      let attendance: DashboardSummary['attendance'] = null;
      let trend: DashboardSummary['trend'] = null;
      let exceptions: DashboardSummary['exceptions'] = null;

      if (canAttendance) {
        const scheduled = date > today ? [] : scoped.filter((employee) => scheduledOn(employee, date));
        const buckets = scheduled.map((employee) => attendanceBucket(employee, date));
        const count = (bucket: Bucket) => buckets.filter((value) => value === bucket).length;
        const absent = count('ABSENT');
        attendance = {
          scheduled: scheduled.length,
          present: scheduled.length - absent,
          absent,
          late: count('LATE'),
          onBreak: count('ON_BREAK'),
          working: count('WORKING') + count('LATE'),
          completed: count('COMPLETED'),
          activeEmployees: scoped.filter((employee) => employee.status === 'ACTIVE').length,
        };

        trend = Array.from({ length: 14 }, (_, index) => {
          const day = addCalendarDays(date, index - 13);
          const dayScheduled = day > today ? [] : scoped.filter((employee) => scheduledOn(employee, day));
          const dayBuckets = dayScheduled.map((employee) => attendanceBucket(employee, day));
          const dayAbsent = dayBuckets.filter((value) => value === 'ABSENT').length;
          return {
            date: day,
            present: dayScheduled.length - dayAbsent,
            late: dayBuckets.filter((value) => value === 'LATE').length,
            absent: dayAbsent,
          };
        });

        const list: DashboardException[] = [];
        scheduled.forEach((employee, index) => {
          const shift = scheduledOn(employee, date)!;
          const name = `${employee.firstName} ${employee.lastName}`;
          if (buckets[index] === 'ABSENT') {
            list.push({
              attendanceDayId: null,
              employeeId: employee.id,
              employeeName: name,
              type: 'ABSENT',
              detail: `No check-in for ${shift.name} (starts ${shift.startLocalTime})`,
            });
          } else if (buckets[index] === 'LATE') {
            list.push({
              attendanceDayId: `00000000-0000-4000-800c-${String(employeeNumber(employee)).padStart(12, '0')}`,
              employeeId: employee.id,
              employeeName: name,
              type: 'LATE',
              detail: `Checked in ${12 + (employeeNumber(employee) % 5) * 6} min after ${shift.startLocalTime}`,
            });
          }
        });
        const flagged = scheduled.find((_employee, index) => buckets[index] === 'COMPLETED');
        if (flagged) {
          list.push({
            attendanceDayId: `00000000-0000-4000-800c-${String(employeeNumber(flagged) + 500).padStart(12, '0')}`,
            employeeId: flagged.id,
            employeeName: `${flagged.firstName} ${flagged.lastName}`,
            type: 'MISSING_CHECK_OUT',
            detail: 'Previous work day has no check-out',
          });
        }
        exceptions = list.slice(0, 20);
      }

      const summary: DashboardSummary = {
        date,
        timezone: getOrganization().timezone,
        generatedAt: nowIso(),
        attendance,
        cameras: permissions.includes('cameras:read') ? CAMERA_SUMMARY : null,
        trend,
        exceptions,
        pendingCorrections: permissions.includes('corrections:review') ? 3 : null,
        recentActivity: permissions.includes('audit:read')
          ? [...auditLogs.all()]
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 10)
              .map((row) => {
                const entry = serializeAudit(row);
                return {
                  id: entry.id,
                  action: entry.action,
                  entityType: entry.entityType,
                  entityId: entry.entityId,
                  actorName: entry.actor?.fullName ?? null,
                  createdAt: entry.createdAt,
                };
              })
          : null,
      };
      return ok(summary);
    }),
  ),
];
