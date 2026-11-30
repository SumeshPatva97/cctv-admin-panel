import { http } from 'msw';
import { addCalendarDays } from '@/lib/datetime';
import type { DashboardException, DashboardSummary } from '@/types/api';
import { liveStateOfDay, presenceRows } from '../attendance-engine';
import { attendanceDays, corrections, mockClock, workSessions } from '../db/seeds/attendance';
import { auditLogs, serializeAudit } from '../db/seeds/audit';
import { cameraSummary } from '../db/seeds/cameras';
import { getOrganization } from '../db/seeds/identity';
import { employees, mockToday } from '../db/seeds/workforce';
import { Validator, apiUrl, ok, route } from '../http';
import { employeeScope } from '../scope';

/**
 * Dashboard mock. Attendance figures are computed from the mock attendance records
 * (`src/mocks/db/seeds/attendance.ts`), so they reconcile with `/attendance` and the reports.
 * The camera summary is computed from the mock cameras in the caller's scope
 * (`src/mocks/db/seeds/cameras.ts`).
 */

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
        const window = presenceRows(scoped, addCalendarDays(date, -13), date);
        const onDate = window.filter((row) => row.date === date);
        // "Scheduled" = scheduled to work that day (absent or attended); people who are not
        // yet due (shift start + grace not passed) are neither present nor absent.
        const scheduledRows = onDate.filter((row) => row.shift !== null || row.day !== null);
        const attended = scheduledRows.filter((row) => row.day !== null);
        const states = attended.map((row) => (date === today ? liveStateOfDay(row.day!.id) : 'COMPLETED'));
        attendance = {
          scheduled: scheduledRows.length,
          present: attended.length,
          absent: scheduledRows.length - attended.length,
          late: attended.filter((row) => row.day!.isLate).length,
          onBreak: states.filter((state) => state === 'ON_BREAK').length,
          working: states.filter((state) => state === 'WORKING').length,
          completed: states.filter((state) => state === 'COMPLETED').length,
          activeEmployees: scoped.filter((employee) => employee.status === 'ACTIVE').length,
        };

        trend = Array.from({ length: 14 }, (_, index) => {
          const day = addCalendarDays(date, index - 13);
          const rows = window.filter((row) => row.date === day);
          return {
            date: day,
            present: rows.filter((row) => row.day !== null).length,
            late: rows.filter((row) => row.day?.isLate).length,
            absent: rows.filter((row) => row.status === 'ABSENT').length,
          };
        });

        const list: DashboardException[] = [];
        const name = (row: (typeof onDate)[number]) => `${row.employee.firstName} ${row.employee.lastName}`;
        for (const row of onDate) {
          if (row.status === 'ABSENT') {
            list.push({
              attendanceDayId: null,
              employeeId: row.employee.id,
              employeeName: name(row),
              type: 'ABSENT',
              detail: `No check-in for ${row.shift?.name ?? 'the scheduled shift'} (starts ${row.shift?.startLocalTime ?? '—'})`,
            });
          } else if (row.day?.isLate) {
            list.push({
              attendanceDayId: row.day.id,
              employeeId: row.employee.id,
              employeeName: name(row),
              type: 'LATE',
              detail: `Checked in ${row.day.lateMinutes} min after ${row.shift?.startLocalTime ?? 'shift start'}`,
            });
          }
          if (row.day?.flaggedForReview) {
            list.push({
              attendanceDayId: row.day.id,
              employeeId: row.employee.id,
              employeeName: name(row),
              type: 'FLAGGED',
              detail: row.day.flagReason ?? 'Flagged for review',
            });
          }
        }
        // Sessions from an earlier work date that are still open.
        const scopedIds = new Set(scoped.map((employee) => employee.id));
        for (const session of workSessions.filter((row) => row.endedAt === null && !row.voidedAt)) {
          const day = attendanceDays.get(session.dayId);
          if (!day || !scopedIds.has(day.employeeId) || day.localWorkDate >= date) continue;
          if (mockClock.now() - Date.parse(session.startedAt) < 16 * 3_600_000) continue;
          const employee = employees.get(day.employeeId)!;
          list.push({
            attendanceDayId: day.id,
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            type: 'MISSING_CHECK_OUT',
            detail: `Work day ${day.localWorkDate} has no check-out`,
          });
        }
        exceptions = list.slice(0, 20);
      }

      let pendingCorrections: number | null = null;
      if (permissions.includes('corrections:review')) {
        const inReviewScope = employeeScope(user, 'corrections:review');
        pendingCorrections = corrections.filter((row) => {
          const employee = employees.get(row.employeeId);
          return row.status === 'PENDING' && employee !== undefined && inReviewScope(employee) && employee.userId !== user.id;
        }).length;
      }

      const summary: DashboardSummary = {
        date,
        timezone: getOrganization().timezone,
        generatedAt: mockClock.iso(),
        attendance,
        cameras: permissions.includes('cameras:read') ? cameraSummary(user) : null,
        trend,
        exceptions,
        pendingCorrections,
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
