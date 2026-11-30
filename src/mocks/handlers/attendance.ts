import { http, HttpResponse } from 'msw';
import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import type { AttendanceAction, AttendanceSummary, AttendanceToday, CorrectionChange } from '@/types/api';
import {
  applyChange,
  dayOfChange,
  performAction,
  serializeCorrection,
  serializeDay,
  serializeDayDetail,
  todayOf,
  validateChange,
} from '../attendance-engine';
import { recordAudit } from '../db/seeds/audit';
import { attendanceDays, corrections, mockClock, scheduledShift, timezoneOf, type CorrectionRow } from '../db/seeds/attendance';
import { getOrganization } from '../db/seeds/identity';
import { employees, type EmployeeRow } from '../db/seeds/workforce';
import { newId, onDbReset } from '../db/store';
import {
  MockApiError,
  Validator,
  apiUrl,
  created,
  errors,
  matchesText,
  ok,
  paginate,
  route,
  type RouteContext,
} from '../http';
import { employeeScope } from '../scope';

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

/** `attendance:self` needs a linked employee record. */
function ownEmployee(context: RouteContext): EmployeeRow {
  const own = employees.find((employee) => employee.userId === context.user.id);
  if (!own) throw errors.forbidden('Your login is not linked to an employee record');
  return own;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateRange(query: URLSearchParams, defaultDays: number): { from: string; to: string } {
  const today = todayInTimeZone(getOrganization().timezone, mockClock.now());
  const to = query.get('to') ?? today;
  const from = query.get('from') ?? addCalendarDays(to, -(defaultDays - 1));
  const details = [];
  if (!DATE.test(from.slice(0, 10))) details.push({ path: 'from', message: 'Must be a date (YYYY-MM-DD)' });
  if (!DATE.test(to.slice(0, 10))) details.push({ path: 'to', message: 'Must be a date (YYYY-MM-DD)' });
  if (details.length === 0 && from.slice(0, 10) > to.slice(0, 10)) {
    details.push({ path: 'to', message: 'Must not be before "from"' });
  }
  if (details.length > 0) throw errors.validation(details);
  return { from: from.slice(0, 10), to: to.slice(0, 10) };
}

function reasonOf(body: Record<string, unknown>, path = 'reason'): string {
  const validator = new Validator(body);
  const reason = validator.string(path, { min: 5, max: 500 });
  validator.assert();
  return reason!;
}

/* ---- Idempotency (the four action endpoints) ---- */

interface StoredResponse {
  fingerprint: string;
  status: number;
  body: AttendanceToday;
}

const idempotencyStore = new Map<string, StoredResponse>();
onDbReset(() => idempotencyStore.clear());

function actionRoute(path: string, action: AttendanceAction, successStatus: number) {
  return http.post(
    apiUrl(path),
    route({ anyOf: ['attendance:self'] }, (context) => {
      const key = context.request.headers.get('Idempotency-Key');
      if (!key || key.length < 8 || key.length > 128) {
        throw new MockApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header (8–128 characters) is required');
      }
      const employee = ownEmployee(context);
      const storeKey = `${context.user.id}:${key}`;
      const fingerprint = `${path}:${JSON.stringify(context.body)}`;
      const stored = idempotencyStore.get(storeKey);
      if (stored) {
        if (stored.fingerprint !== fingerprint) {
          throw new MockApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
        }
        // Same key + same body: replay the original response.
        return HttpResponse.json(
          { data: stored.body },
          { status: stored.status, headers: { 'Idempotency-Replayed': 'true', 'X-Request-Id': context.requestId } },
        );
      }

      const body = context.body as { clientTime?: string; note?: string; siteId?: string; breakType?: string };
      if (body.breakType !== undefined && !['MEAL', 'REST', 'OTHER'].includes(body.breakType)) {
        throw errors.validation([{ path: 'breakType', message: 'Must be one of: MEAL, REST, OTHER' }]);
      }
      if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500)) {
        throw errors.validation([{ path: 'note', message: 'Must be at most 500 characters' }]);
      }
      const result = performAction(employee, context.user, action, {
        clientTime: body.clientTime ?? null,
        note: body.note?.trim() || null,
        siteId: body.siteId ?? null,
        breakType: body.breakType as 'MEAL' | 'REST' | 'OTHER' | undefined,
      });
      idempotencyStore.set(storeKey, { fingerprint, status: successStatus, body: result });
      return ok(result, successStatus);
    }),
  );
}

/* ---- Corrections ---- */

function findCorrection(id: string | undefined): CorrectionRow {
  const row = corrections.get(id);
  if (!row) throw errors.notFound('Correction request');
  return row;
}

/** A reviewer may act on requests of employees in their `corrections:review` scope, never their own. */
function reviewable(context: RouteContext, row: CorrectionRow): EmployeeRow {
  const employee = employees.get(row.employeeId);
  if (!employee || !employeeScope(context.user, 'corrections:review')(employee)) throw errors.notFound('Correction request');
  if (employee.userId === context.user.id || row.requestedByUserId === context.user.id) {
    throw errors.forbidden('You cannot review your own correction request');
  }
  if (row.status !== 'PENDING') {
    throw errors.conflict(`This request has already been ${row.status.toLowerCase()}`);
  }
  return employee;
}

export const handlers = [
  /* ---------------- self-service ---------------- */
  http.get(
    apiUrl('/attendance/me/today'),
    route({ anyOf: ['attendance:self'] }, (context) => ok(todayOf(ownEmployee(context)))),
  ),

  http.get(
    apiUrl('/attendance/me/summary'),
    route({ anyOf: ['attendance:self'] }, (context) => {
      const employee = ownEmployee(context);
      const { from, to } = dateRange(context.query, 30);
      const days = attendanceDays
        .filter((day) => day.employeeId === employee.id && day.localWorkDate >= from && day.localWorkDate <= to)
        .sort((a, b) => a.localWorkDate.localeCompare(b.localWorkDate))
        .map((day) => serializeDay(day));
      const today = todayInTimeZone(timezoneOf(employee), mockClock.now());
      let scheduledSeconds = 0;
      for (let date = from; date <= to && date <= today; date = addCalendarDays(date, 1)) {
        scheduledSeconds += (scheduledShift(employee, date)?.scheduledMinutes ?? 0) * 60;
      }
      const sum = (pick: (day: (typeof days)[number]) => number) => days.reduce((total, day) => total + pick(day), 0);
      const summary: AttendanceSummary = {
        from,
        to,
        daysWorked: days.length,
        lateDays: days.filter((day) => day.isLate).length,
        grossWorkSeconds: sum((day) => day.grossWorkSeconds),
        breakSeconds: sum((day) => day.breakSeconds),
        netWorkSeconds: sum((day) => day.netWorkSeconds),
        scheduledSeconds,
        days: days.map((day) => ({
          localWorkDate: day.localWorkDate,
          netWorkSeconds: day.netWorkSeconds,
          isLate: day.isLate,
          status: day.status,
        })),
      };
      return ok(summary);
    }),
  ),

  http.get(
    apiUrl('/attendance/me'),
    route({ anyOf: ['attendance:self'] }, (context) => {
      const employee = ownEmployee(context);
      const { from, to } = dateRange(context.query, 30);
      const rows = attendanceDays
        .filter((day) => day.employeeId === employee.id && day.localWorkDate >= from && day.localWorkDate <= to)
        .map((day) => serializeDay(day));
      return paginate(rows, context.query, {
        sortable: { localWorkDate: (day) => day.localWorkDate, netWorkSeconds: (day) => day.netWorkSeconds },
        defaultSort: 'localWorkDate:desc',
      });
    }),
  ),

  actionRoute('/attendance/check-in', 'CHECK_IN', 201),
  actionRoute('/attendance/check-out', 'CHECK_OUT', 200),
  actionRoute('/attendance/breaks/start', 'BREAK_START', 201),
  actionRoute('/attendance/breaks/end', 'BREAK_END', 200),

  /* ---------------- corrections (registered before /attendance/:attendanceId) ---------------- */
  http.get(
    apiUrl('/attendance/corrections'),
    route({ anyOf: ['attendance:self', 'corrections:review'] }, (context) => {
      const scope = context.query.get('scope') ?? 'mine';
      const status = context.query.get('status');
      const employeeIdFilter = context.query.get('employeeId');
      const from = context.query.get('from');
      const to = context.query.get('to');
      let rows: CorrectionRow[];
      if (scope === 'review') {
        if (!context.permissions.includes('corrections:review')) throw errors.forbidden();
        const inScope = employeeScope(context.user, 'corrections:review');
        rows = corrections.filter((row) => {
          const employee = employees.get(row.employeeId);
          return employee !== undefined && inScope(employee);
        });
      } else if (scope === 'mine') {
        if (!context.permissions.includes('attendance:self')) throw errors.forbidden();
        const own = ownEmployee(context);
        rows = corrections.filter((row) => row.employeeId === own.id);
      } else {
        throw errors.validation([{ path: 'scope', message: 'Must be one of: mine, review' }]);
      }
      const filtered = rows
        .filter(
          (row) =>
            (!status || row.status === status) &&
            (!employeeIdFilter || row.employeeId === employeeIdFilter) &&
            (!from || row.localWorkDate >= from.slice(0, 10)) &&
            (!to || row.localWorkDate <= to.slice(0, 10)),
        )
        .map(serializeCorrection);
      return paginate(filtered, context.query, {
        sortable: { createdAt: (row) => row.createdAt, localWorkDate: (row) => row.localWorkDate },
        defaultSort: 'createdAt:desc',
      });
    }),
  ),

  http.get(
    apiUrl('/attendance/corrections/:id'),
    route({ anyOf: ['attendance:self', 'corrections:review'] }, (context) => {
      const row = findCorrection(context.params.id);
      const employee = employees.get(row.employeeId);
      const isOwner = employee?.userId === context.user.id;
      const canReview =
        employee !== undefined &&
        context.permissions.includes('corrections:review') &&
        employeeScope(context.user, 'corrections:review')(employee);
      if (!isOwner && !canReview) throw errors.notFound('Correction request');
      return ok(serializeCorrection(row));
    }),
  ),

  http.post(
    apiUrl('/attendance/corrections'),
    route({ anyOf: ['attendance:self'] }, (context) => {
      const employee = ownEmployee(context);
      const validator = new Validator(context.body);
      const localWorkDate = validator.date('localWorkDate');
      if (!localWorkDate) validator.fail('localWorkDate', 'Required');
      const reason = validator.string('reason', { min: 5, max: 500 });
      validator.assert();
      const change = context.body.change as CorrectionChange;
      validateChange(employee, change);

      const now = mockClock.iso();
      const row: CorrectionRow = {
        id: newId(),
        employeeId: employee.id,
        attendanceDayId: dayOfChange(employee, change, localWorkDate!)?.id ?? null,
        localWorkDate: localWorkDate!,
        requestedChange: change,
        reason: reason!,
        status: 'PENDING',
        requestedByUserId: context.user.id,
        reviewedByUserId: null,
        reviewedAt: null,
        reviewNote: null,
        createdAt: now,
        updatedAt: now,
      };
      corrections.insert(row);
      recordAudit(context.user, 'correction.requested', 'correction_request', row.id, { type: change.type }, context.requestId);
      return created(serializeCorrection(row));
    }),
  ),

  http.post(
    apiUrl('/attendance/corrections/:id/approve'),
    route({ anyOf: ['corrections:review'] }, (context) => {
      const row = findCorrection(context.params.id);
      const employee = reviewable(context, row);
      const note = typeof context.body.note === 'string' && context.body.note.trim() ? context.body.note.trim() : null;
      if (note && note.length > 500) throw errors.validation([{ path: 'note', message: 'Must be at most 500 characters' }]);
      const day = applyChange(employee, row.requestedChange, context.user, row.reason, row.id);
      corrections.update(row.id, {
        status: 'APPROVED',
        attendanceDayId: day.id,
        reviewedByUserId: context.user.id,
        reviewedAt: mockClock.iso(),
        reviewNote: note,
        updatedAt: mockClock.iso(),
      });
      recordAudit(context.user, 'correction.approved', 'correction_request', row.id, { employeeId: employee.id, note }, context.requestId);
      return ok(serializeCorrection(row));
    }),
  ),

  http.post(
    apiUrl('/attendance/corrections/:id/reject'),
    route({ anyOf: ['corrections:review'] }, (context) => {
      const row = findCorrection(context.params.id);
      const employee = reviewable(context, row);
      const validator = new Validator(context.body);
      const note = validator.string('note', { min: 1, max: 500 });
      validator.assert();
      corrections.update(row.id, {
        status: 'REJECTED',
        reviewedByUserId: context.user.id,
        reviewedAt: mockClock.iso(),
        reviewNote: note!,
        updatedAt: mockClock.iso(),
      });
      recordAudit(context.user, 'correction.rejected', 'correction_request', row.id, { employeeId: employee.id }, context.requestId);
      return ok(serializeCorrection(row));
    }),
  ),

  http.post(
    apiUrl('/attendance/corrections/:id/cancel'),
    route({ anyOf: ['attendance:self'] }, (context) => {
      const row = findCorrection(context.params.id);
      const own = ownEmployee(context);
      if (row.employeeId !== own.id) throw errors.notFound('Correction request');
      if (row.status !== 'PENDING') throw errors.conflict('Only pending requests can be cancelled');
      corrections.update(row.id, { status: 'CANCELLED', updatedAt: mockClock.iso() });
      return ok(serializeCorrection(row));
    }),
  ),

  /* ---------------- admin ---------------- */
  http.post(
    apiUrl('/attendance/adjustments'),
    route({ anyOf: ['attendance:manage'] }, (context) => {
      const employee = employees.get(typeof context.body.employeeId === 'string' ? context.body.employeeId : null);
      if (!employee || !employeeScope(context.user, 'attendance:manage')(employee)) {
        throw errors.unprocessable('Unknown employee', [{ path: 'employeeId', message: 'Unknown employee' }]);
      }
      const reason = reasonOf(context.body);
      const day = applyChange(employee, context.body.change as CorrectionChange, context.user, reason);
      return created(serializeDayDetail(day));
    }),
  ),

  http.get(
    apiUrl('/attendance'),
    route({ anyOf: ['attendance:read'] }, (context) => {
      const { query } = context;
      const { from, to } = dateRange(query, 30);
      const inScope = employeeScope(context.user, 'attendance:read');
      const employeeIdFilter = query.get('employeeId');
      const departmentId = query.get('departmentId');
      const siteId = query.get('siteId');
      const status = query.get('status');
      const isLate = query.get('isLate');
      const flagged = query.get('flagged');
      const q = query.get('q');

      const rows = attendanceDays
        .filter((day) => {
          if (day.localWorkDate < from || day.localWorkDate > to) return false;
          const employee = employees.get(day.employeeId);
          if (!employee || !inScope(employee)) return false;
          return (
            (!employeeIdFilter || employee.id === employeeIdFilter) &&
            (!departmentId || employee.departmentId === departmentId) &&
            (!siteId || employee.siteId === siteId) &&
            (!flagged || String(day.flaggedForReview) === flagged) &&
            matchesText(q, `${employee.firstName} ${employee.lastName}`, employee.employeeCode)
          );
        })
        .map((day) => serializeDay(day))
        .filter((day) => (!status || day.status === status) && (!isLate || String(day.isLate) === isLate));

      return paginate(rows, query, {
        sortable: { localWorkDate: (day) => day.localWorkDate, netWorkSeconds: (day) => day.netWorkSeconds },
        defaultSort: 'localWorkDate:desc',
      });
    }),
  ),

  http.get(
    apiUrl('/attendance/:attendanceId'),
    route({ anyOf: ['attendance:read', 'attendance:self'] }, (context) => {
      const day = attendanceDays.get(context.params.attendanceId);
      const employee = employees.get(day?.employeeId);
      const isOwn = employee?.userId === context.user.id;
      const canRead =
        employee !== undefined &&
        context.permissions.includes('attendance:read') &&
        employeeScope(context.user, 'attendance:read')(employee);
      if (!day || (!isOwn && !canRead)) throw errors.notFound('Attendance record');
      return ok(serializeDayDetail(day));
    }),
  ),
];
