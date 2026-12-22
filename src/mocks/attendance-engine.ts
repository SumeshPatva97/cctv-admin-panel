import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import type {
  AttendanceAction,
  AttendanceDay,
  AttendanceDayDetail,
  AttendanceEvent,
  AttendanceState,
  AttendanceToday,
  Break,
  BreakType,
  CorrectionChange,
  CorrectionRequest,
  WorkSession,
} from '@/types/api';
import { recordAudit } from './db/seeds/audit';
import {
  attendanceDays,
  attendanceEvents,
  breaks,
  corrections,
  isoWeekday,
  mockClock,
  scheduledShift,
  shiftWindow,
  timezoneOf,
  workSessions,
  type BreakRow,
  type CorrectionRow,
  type DayRow,
  type EventRow,
  type SessionRow,
} from './db/seeds/attendance';
import { users, type UserRow } from './db/seeds/identity';
import { assignmentOn, departments, employees, shifts, type EmployeeRow, type ShiftRow } from './db/seeds/workforce';
import { newId } from './db/store';
import { MockApiError, errors } from './http';

/**
 * A small attendance engine for the mock API. It follows contract §6: the
 * NOT_STARTED → WORKING ⇄ ON_BREAK → COMPLETED (→ WORKING) state machine, work-date rules
 * for overnight shifts, paid/unpaid break policy, lateness, corrections and adjustments.
 */

const iso = (ms: number) => new Date(ms).toISOString();
const seconds = (fromIso: string, toMs: number) => Math.max(0, Math.round((toMs - Date.parse(fromIso)) / 1000));

function invalidTransition(message: string): MockApiError {
  return new MockApiError(409, 'INVALID_STATE_TRANSITION', message);
}

/* ------------------------------------------------------------------ */
/* Lookups                                                              */
/* ------------------------------------------------------------------ */

export function findDay(employeeIdValue: string, date: string): DayRow | undefined {
  return attendanceDays.find((day) => day.employeeId === employeeIdValue && day.localWorkDate === date);
}

function sessionsOfDay(dayId: string): SessionRow[] {
  return workSessions.filter((session) => session.dayId === dayId).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function breaksOfSession(sessionId: string): BreakRow[] {
  return breaks.filter((row) => row.workSessionId === sessionId).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function shiftOfDay(day: DayRow): ShiftRow | null {
  return shifts.get(day.shiftId) ?? null;
}

function openSessionOf(employeeIdValue: string): SessionRow | undefined {
  return workSessions.find(
    (session) => session.employeeId === employeeIdValue && session.endedAt === null && session.voidedAt === null,
  );
}

/**
 * Work date for a check-in at `nowMs`: the local date, or the previous day when that day's
 * assigned shift is overnight and has not ended yet.
 */
export function workDateFor(employee: EmployeeRow, nowMs: number): string {
  const timezone = timezoneOf(employee);
  const localDate = todayInTimeZone(timezone, nowMs);
  const previous = addCalendarDays(localDate, -1);
  const previousShift = scheduledShift(employee, previous);
  if (previousShift?.isOvernight && nowMs < shiftWindow(previousShift, previous, timezone).end) return previous;
  return localDate;
}

/* ------------------------------------------------------------------ */
/* Totals                                                               */
/* ------------------------------------------------------------------ */

interface Totals {
  gross: number;
  breakSeconds: number;
  deducted: number;
  net: number;
}

function totalsOf(sessions: SessionRow[], shift: ShiftRow | null, nowMs: number): Totals {
  let gross = 0;
  let paid = 0;
  let unpaid = 0;
  for (const session of sessions) {
    if (session.voidedAt) continue;
    const end = session.endedAt ? Date.parse(session.endedAt) : nowMs;
    gross += seconds(session.startedAt, end);
    for (const row of breaksOfSession(session.id)) {
      const duration = seconds(row.startedAt, row.endedAt ? Date.parse(row.endedAt) : nowMs);
      if (shift?.breakPolicy.paidBreakTypes.includes(row.breakType)) paid += duration;
      else unpaid += duration;
    }
  }
  const cap = shift?.breakPolicy.paidBreakMinutesCap;
  const overCap = cap === null || cap === undefined ? 0 : Math.max(0, paid - cap * 60);
  const deducted = unpaid + overCap;
  return { gross, breakSeconds: paid + unpaid, deducted, net: Math.max(0, gross - deducted) };
}

/* ------------------------------------------------------------------ */
/* Serializers                                                          */
/* ------------------------------------------------------------------ */

function serializeBreak(row: BreakRow): Break {
  return {
    id: row.id,
    workSessionId: row.workSessionId,
    breakType: row.breakType,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    durationSeconds: row.endedAt ? seconds(row.startedAt, Date.parse(row.endedAt)) : null,
  };
}

function serializeSession(row: SessionRow): WorkSession {
  return {
    id: row.id,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    source: row.source,
    siteId: row.siteId,
    voidedAt: row.voidedAt,
    durationSeconds: row.endedAt ? seconds(row.startedAt, Date.parse(row.endedAt)) : null,
    breaks: breaksOfSession(row.id).map(serializeBreak),
  };
}

function serializeEvent(row: EventRow): AttendanceEvent {
  const actor = users.get(row.actorUserId);
  return {
    id: row.id,
    eventType: row.eventType,
    occurredAt: row.occurredAt,
    receivedAt: row.receivedAt,
    clientReportedAt: row.clientReportedAt,
    source: row.source,
    actor: actor ? { id: actor.id, fullName: actor.fullName } : null,
    note: row.note,
    metadata: row.metadata,
  };
}

export function serializeDay(day: DayRow, nowMs = mockClock.now()): AttendanceDay {
  const employee = employees.get(day.employeeId)!;
  const department = departments.get(employee.departmentId);
  const shift = shiftOfDay(day);
  const sessions = sessionsOfDay(day.id);
  const active = sessions.filter((session) => !session.voidedAt);
  const totals = totalsOf(sessions, shift, nowMs);
  const first = active[0]?.startedAt ?? null;
  const ended = active.flatMap((session) => (session.endedAt ? [session.endedAt] : [])).sort();

  let isLate = false;
  let lateMinutes = 0;
  if (shift && first && shift.workDays.includes(isoWeekday(day.localWorkDate))) {
    const start = shiftWindow(shift, day.localWorkDate, day.timezone).start;
    const minutesAfterStart = Math.floor((Date.parse(first) - start) / 60_000);
    if (minutesAfterStart > shift.lateGraceMinutes) {
      isLate = true;
      lateMinutes = minutesAfterStart;
    }
  }

  return {
    id: day.id,
    employeeId: day.employeeId,
    employee: {
      id: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
      departmentId: employee.departmentId,
      departmentName: department?.name ?? null,
    },
    localWorkDate: day.localWorkDate,
    timezone: day.timezone,
    shift: shift
      ? { id: shift.id, name: shift.name, startLocalTime: shift.startLocalTime, endLocalTime: shift.endLocalTime }
      : null,
    status: active.some((session) => session.endedAt === null) ? 'IN_PROGRESS' : 'COMPLETED',
    firstCheckInAt: first,
    lastCheckOutAt: ended[ended.length - 1] ?? null,
    isLate,
    lateMinutes,
    grossWorkSeconds: totals.gross,
    breakSeconds: totals.breakSeconds,
    deductedBreakSeconds: totals.deducted,
    netWorkSeconds: totals.net,
    flaggedForReview: day.flaggedForReview,
    flagReason: day.flagReason,
    hasAdjustments: day.hasAdjustments,
    createdAt: day.createdAt,
    updatedAt: day.updatedAt,
  };
}

export function serializeCorrection(row: CorrectionRow): CorrectionRequest {
  const employee = employees.get(row.employeeId)!;
  const requestedBy = users.get(row.requestedByUserId);
  const reviewedBy = users.get(row.reviewedByUserId);
  return {
    id: row.id,
    employeeId: row.employeeId,
    employee: {
      id: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
    },
    attendanceDayId: row.attendanceDayId,
    localWorkDate: row.localWorkDate,
    type: row.requestedChange.type,
    requestedChange: row.requestedChange,
    reason: row.reason,
    status: row.status,
    requestedBy: { id: row.requestedByUserId, fullName: requestedBy?.fullName ?? 'Unknown user' },
    reviewedBy: reviewedBy ? { id: reviewedBy.id, fullName: reviewedBy.fullName } : null,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeDayDetail(day: DayRow): AttendanceDayDetail {
  return {
    ...serializeDay(day),
    sessions: sessionsOfDay(day.id).map(serializeSession),
    events: attendanceEvents
      .filter((event) => event.dayId === day.id)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
      .map(serializeEvent),
    corrections: corrections
      .filter((row) => row.attendanceDayId === day.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(serializeCorrection),
  };
}

/* ------------------------------------------------------------------ */
/* Today + actions                                                      */
/* ------------------------------------------------------------------ */

const ALLOWED: Record<AttendanceState, AttendanceAction[]> = {
  NOT_STARTED: ['CHECK_IN'],
  WORKING: ['BREAK_START', 'CHECK_OUT'],
  ON_BREAK: ['BREAK_END', 'CHECK_OUT'],
  COMPLETED: ['CHECK_IN'],
};

export function todayOf(employee: EmployeeRow): AttendanceToday {
  const nowMs = mockClock.now();
  const open = openSessionOf(employee.id);
  const workDate = open ? attendanceDays.get(open.dayId)!.localWorkDate : workDateFor(employee, nowMs);
  const day = open ? attendanceDays.get(open.dayId)! : findDay(employee.id, workDate);
  const openBreak = open ? breaks.find((row) => row.workSessionId === open.id && row.endedAt === null) : undefined;

  const hasCompleted = day ? sessionsOfDay(day.id).some((session) => !session.voidedAt && session.endedAt) : false;
  const state: AttendanceState = openBreak ? 'ON_BREAK' : open ? 'WORKING' : hasCompleted ? 'COMPLETED' : 'NOT_STARTED';

  const assignment = assignmentOn(employee.id, workDate);
  const shift = day ? shiftOfDay(day) : (shifts.get(assignment?.shiftId) ?? null);
  const totals = day ? totalsOf(sessionsOfDay(day.id), shift, nowMs) : { gross: 0, breakSeconds: 0, deducted: 0, net: 0 };

  return {
    state,
    serverTime: iso(nowMs),
    timezone: timezoneOf(employee),
    localDate: workDate,
    shift: shift
      ? {
          id: shift.id,
          name: shift.name,
          startLocalTime: shift.startLocalTime,
          endLocalTime: shift.endLocalTime,
          lateGraceMinutes: shift.lateGraceMinutes,
        }
      : null,
    day: day ? serializeDay(day, nowMs) : null,
    openSession: open ? serializeSession(open) : null,
    openBreak: openBreak ? serializeBreak(openBreak) : null,
    liveGrossWorkSeconds: totals.gross,
    liveBreakSeconds: totals.breakSeconds,
    liveNetWorkSeconds: totals.net,
    allowedActions: ALLOWED[state],
  };
}

function addEvent(
  day: DayRow,
  eventType: EventRow['eventType'],
  atMs: number,
  actor: UserRow,
  options: { clientTime?: string | null; note?: string | null; metadata?: Record<string, unknown> | null; source?: EventRow['source'] } = {},
) {
  attendanceEvents.insert({
    id: newId(),
    dayId: day.id,
    employeeId: day.employeeId,
    eventType,
    occurredAt: iso(atMs),
    receivedAt: iso(mockClock.now()),
    clientReportedAt: options.clientTime ?? null,
    source: options.source ?? 'EMPLOYEE_MANUAL',
    actorUserId: actor.id,
    note: options.note ?? null,
    metadata: options.metadata ?? null,
  });
  attendanceDays.update(day.id, { updatedAt: iso(mockClock.now()) });
}

function ensureDay(employee: EmployeeRow, date: string): DayRow {
  const existing = findDay(employee.id, date);
  if (existing) return existing;
  const nowIso = mockClock.iso();
  return attendanceDays.insert({
    id: newId(),
    employeeId: employee.id,
    localWorkDate: date,
    timezone: timezoneOf(employee),
    shiftId: assignmentOn(employee.id, date)?.shiftId ?? null,
    flaggedForReview: false,
    flagReason: null,
    hasAdjustments: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export interface ActionInput {
  clientTime?: string | null;
  note?: string | null;
  siteId?: string | null;
  breakType?: BreakType;
}

export function performAction(employee: EmployeeRow, actor: UserRow, action: AttendanceAction, input: ActionInput): AttendanceToday {
  const nowMs = mockClock.now();
  const open = openSessionOf(employee.id);
  const openBreak = open ? breaks.find((row) => row.workSessionId === open.id && row.endedAt === null) : undefined;

  switch (action) {
    case 'CHECK_IN': {
      if (open) throw invalidTransition('You are already checked in. Check out before starting a new session.');
      const day = ensureDay(employee, workDateFor(employee, nowMs));
      workSessions.insert({
        id: newId(),
        dayId: day.id,
        employeeId: employee.id,
        startedAt: iso(nowMs),
        endedAt: null,
        source: 'EMPLOYEE_MANUAL',
        siteId: input.siteId ?? employee.siteId,
        voidedAt: null,
      });
      addEvent(day, 'CHECK_IN', nowMs, actor, input);
      break;
    }
    case 'CHECK_OUT': {
      if (!open) throw invalidTransition('You are not checked in, so there is nothing to check out of.');
      // Checking out with an open break ends the break at the same instant.
      if (openBreak) breaks.update(openBreak.id, { endedAt: iso(nowMs) });
      workSessions.update(open.id, { endedAt: iso(nowMs) });
      const day = attendanceDays.get(open.dayId)!;
      if (openBreak) addEvent(day, 'BREAK_END', nowMs, actor, { clientTime: input.clientTime });
      addEvent(day, 'CHECK_OUT', nowMs, actor, input);
      break;
    }
    case 'BREAK_START': {
      if (!open) throw invalidTransition('Check in before starting a break.');
      if (openBreak) throw invalidTransition('You are already on a break.');
      breaks.insert({
        id: newId(),
        workSessionId: open.id,
        employeeId: employee.id,
        breakType: input.breakType ?? 'REST',
        startedAt: iso(nowMs),
        endedAt: null,
      });
      addEvent(attendanceDays.get(open.dayId)!, 'BREAK_START', nowMs, actor, {
        clientTime: input.clientTime,
        metadata: { breakType: input.breakType ?? 'REST' },
      });
      break;
    }
    case 'BREAK_END': {
      if (!open || !openBreak) throw invalidTransition('You are not on a break.');
      breaks.update(openBreak.id, { endedAt: iso(nowMs) });
      addEvent(attendanceDays.get(open.dayId)!, 'BREAK_END', nowMs, actor, { clientTime: input.clientTime });
      break;
    }
  }
  return todayOf(employee);
}

/* ------------------------------------------------------------------ */
/* Corrections and adjustments                                          */
/* ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;

function parseInstant(value: unknown, path: string): number {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(ms)) throw errors.validation([{ path, message: 'Must be an ISO 8601 timestamp' }]);
  return ms;
}

function assertSessionRange(employee: EmployeeRow, start: number, end: number, exceptSessionId: string | null, basePath: string) {
  const nowMs = mockClock.now();
  if (start > nowMs) throw errors.validation([{ path: `${basePath}.startedAt`, message: 'Time cannot be in the future' }]);
  if (end > nowMs) throw errors.validation([{ path: `${basePath}.endedAt`, message: 'Time cannot be in the future' }]);
  if (end <= start) throw errors.validation([{ path: `${basePath}.endedAt`, message: 'End must be after start' }]);
  if (end - start > DAY_MS) {
    throw errors.validation([{ path: `${basePath}.endedAt`, message: 'A session cannot be longer than 24 hours' }]);
  }
  const overlapping = workSessions.find(
    (session) =>
      session.employeeId === employee.id &&
      session.id !== exceptSessionId &&
      !session.voidedAt &&
      Date.parse(session.startedAt) < end &&
      (session.endedAt ? Date.parse(session.endedAt) : nowMs) > start,
  );
  if (overlapping) {
    throw errors.conflict('This would overlap another work session of the same employee', [
      { path: `${basePath}.startedAt`, message: 'Overlaps another work session' },
    ]);
  }
}

function ownSession(employee: EmployeeRow, id: unknown, basePath: string): SessionRow {
  const session = workSessions.get(typeof id === 'string' ? id : null);
  if (!session || session.employeeId !== employee.id) {
    throw errors.unprocessable('Unknown work session', [{ path: `${basePath}.workSessionId`, message: 'Unknown work session' }]);
  }
  if (session.voidedAt) throw errors.conflict('This work session has already been voided');
  return session;
}

/**
 * Check a requested change against the §6 rules without applying it. Used when a request is
 * created and again when it is approved (the data may have changed in between).
 */
export function validateChange(employee: EmployeeRow, change: CorrectionChange, basePath = 'change'): void {
  switch (change?.type) {
    case 'ADD_SESSION': {
      const start = parseInstant(change.startedAt, `${basePath}.startedAt`);
      const end = parseInstant(change.endedAt, `${basePath}.endedAt`);
      assertSessionRange(employee, start, end, null, basePath);
      return;
    }
    case 'EDIT_SESSION': {
      const session = ownSession(employee, change.workSessionId, basePath);
      if (change.startedAt === undefined && change.endedAt === undefined) {
        throw errors.validation([{ path: `${basePath}.startedAt`, message: 'Provide a new start or end time' }]);
      }
      const start = change.startedAt !== undefined ? parseInstant(change.startedAt, `${basePath}.startedAt`) : Date.parse(session.startedAt);
      const end =
        change.endedAt !== undefined
          ? parseInstant(change.endedAt, `${basePath}.endedAt`)
          : session.endedAt
            ? Date.parse(session.endedAt)
            : mockClock.now();
      assertSessionRange(employee, start, end, session.id, basePath);
      return;
    }
    case 'VOID_SESSION':
      ownSession(employee, change.workSessionId, basePath);
      return;
    case 'EDIT_BREAK': {
      const row = breaks.get(typeof change.breakId === 'string' ? change.breakId : null);
      if (!row || row.employeeId !== employee.id) {
        throw errors.unprocessable('Unknown break', [{ path: `${basePath}.breakId`, message: 'Unknown break' }]);
      }
      if (change.startedAt === undefined && change.endedAt === undefined) {
        throw errors.validation([{ path: `${basePath}.startedAt`, message: 'Provide a new start or end time' }]);
      }
      const session = workSessions.get(row.workSessionId)!;
      const start = change.startedAt !== undefined ? parseInstant(change.startedAt, `${basePath}.startedAt`) : Date.parse(row.startedAt);
      const end =
        change.endedAt !== undefined
          ? parseInstant(change.endedAt, `${basePath}.endedAt`)
          : row.endedAt
            ? Date.parse(row.endedAt)
            : mockClock.now();
      if (end > mockClock.now()) throw errors.validation([{ path: `${basePath}.endedAt`, message: 'Time cannot be in the future' }]);
      if (end <= start) throw errors.validation([{ path: `${basePath}.endedAt`, message: 'End must be after start' }]);
      const sessionEnd = session.endedAt ? Date.parse(session.endedAt) : mockClock.now();
      if (start < Date.parse(session.startedAt) || end > sessionEnd) {
        throw errors.validation([{ path: `${basePath}.startedAt`, message: 'A break must lie inside its work session' }]);
      }
      return;
    }
    default:
      throw errors.validation([{ path: `${basePath}.type`, message: 'Unknown change type' }]);
  }
}

/** Apply a change, append the ADMIN_ADJUSTMENT event (before/after) and return the affected day. */
export function applyChange(
  employee: EmployeeRow,
  change: CorrectionChange,
  actor: UserRow,
  reason: string,
  correctionRequestId: string | null = null,
): DayRow {
  validateChange(employee, change);
  const snapshot = (session: SessionRow | undefined) =>
    session ? { startedAt: session.startedAt, endedAt: session.endedAt, voidedAt: session.voidedAt } : null;
  let day: DayRow;
  let before: unknown = null;
  let after: unknown = null;

  switch (change.type) {
    case 'ADD_SESSION': {
      const start = Date.parse(change.startedAt);
      day = ensureDay(employee, todayInTimeZone(timezoneOf(employee), start));
      const session = workSessions.insert({
        id: newId(),
        dayId: day.id,
        employeeId: employee.id,
        startedAt: change.startedAt,
        endedAt: change.endedAt,
        source: 'ADMIN_MANUAL',
        siteId: employee.siteId,
        voidedAt: null,
      });
      after = snapshot(session);
      break;
    }
    case 'EDIT_SESSION': {
      const session = workSessions.get(change.workSessionId)!;
      day = attendanceDays.get(session.dayId)!;
      before = snapshot(session);
      workSessions.update(session.id, {
        ...(change.startedAt !== undefined ? { startedAt: change.startedAt } : {}),
        ...(change.endedAt !== undefined ? { endedAt: change.endedAt } : {}),
      });
      after = snapshot(session);
      break;
    }
    case 'VOID_SESSION': {
      const session = workSessions.get(change.workSessionId)!;
      day = attendanceDays.get(session.dayId)!;
      before = snapshot(session);
      workSessions.update(session.id, { voidedAt: mockClock.iso(), endedAt: session.endedAt ?? mockClock.iso() });
      after = snapshot(session);
      break;
    }
    case 'EDIT_BREAK': {
      const row = breaks.get(change.breakId)!;
      day = attendanceDays.get(workSessions.get(row.workSessionId)!.dayId)!;
      before = { startedAt: row.startedAt, endedAt: row.endedAt };
      breaks.update(row.id, {
        ...(change.startedAt !== undefined ? { startedAt: change.startedAt } : {}),
        ...(change.endedAt !== undefined ? { endedAt: change.endedAt } : {}),
      });
      after = { startedAt: row.startedAt, endedAt: row.endedAt };
      break;
    }
  }

  attendanceDays.update(day.id, { hasAdjustments: true, flaggedForReview: false, flagReason: null });
  addEvent(day, 'ADMIN_ADJUSTMENT', mockClock.now(), actor, {
    source: 'ADMIN_MANUAL',
    note: reason,
    metadata: { change, before, after, reason, correctionRequestId },
  });
  recordAudit(actor, 'attendance.adjusted', 'attendance_day', day.id, {
    employeeId: employee.id,
    reason,
    change: { type: change.type },
    correctionRequestId,
  });
  return day;
}

/** The attendance day a requested change refers to (for linking a new request to it). */
export function dayOfChange(employee: EmployeeRow, change: CorrectionChange, localWorkDate: string): DayRow | undefined {
  if (change.type === 'EDIT_SESSION' || change.type === 'VOID_SESSION') {
    return attendanceDays.get(workSessions.get(change.workSessionId)?.dayId);
  }
  if (change.type === 'EDIT_BREAK') {
    return attendanceDays.get(workSessions.get(breaks.get(change.breakId)?.workSessionId)?.dayId);
  }
  return findDay(employee.id, localWorkDate);
}

/* ------------------------------------------------------------------ */
/* Reporting helpers (dashboard + reports)                              */
/* ------------------------------------------------------------------ */

export type PresenceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'IN_PROGRESS';

export interface PresenceRow {
  employee: EmployeeRow;
  date: string;
  shift: ShiftRow | null;
  status: PresenceStatus;
  day: AttendanceDay | null;
}

/**
 * One row per employee per date on which they either worked or were scheduled to.
 * Absent = scheduled, no attendance day, and the shift start + grace has passed.
 */
export function presenceRows(scoped: readonly EmployeeRow[], from: string, to: string): PresenceRow[] {
  const nowMs = mockClock.now();
  const dayIndex = new Map<string, DayRow>();
  for (const day of attendanceDays.all()) dayIndex.set(`${day.employeeId}|${day.localWorkDate}`, day);

  const rows: PresenceRow[] = [];
  for (const employee of scoped) {
    const timezone = timezoneOf(employee);
    const today = todayInTimeZone(timezone, nowMs);
    for (let date = from; date <= to && date <= today; date = addCalendarDays(date, 1)) {
      const row = dayIndex.get(`${employee.id}|${date}`);
      const shift = employee.status === 'ACTIVE' || row ? scheduledShift(employee, date) : null;
      if (row) {
        const day = serializeDay(row, nowMs);
        const status: PresenceStatus = day.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : day.isLate ? 'LATE' : 'PRESENT';
        rows.push({ employee, date, shift: shiftOfDay(row), status, day });
      } else if (shift && nowMs > shiftWindow(shift, date, timezone).start + shift.lateGraceMinutes * 60_000) {
        rows.push({ employee, date, shift, status: 'ABSENT', day: null });
      }
    }
  }
  return rows;
}

/** Live state of an employee's attendance day (for today's dashboard counters). */
export function liveStateOfDay(dayId: string): AttendanceState {
  const sessions = workSessions.filter((session) => session.dayId === dayId && !session.voidedAt);
  const open = sessions.find((session) => session.endedAt === null);
  if (!open) return sessions.length > 0 ? 'COMPLETED' : 'NOT_STARTED';
  return breaks.find((row) => row.workSessionId === open.id && row.endedAt === null) ? 'ON_BREAK' : 'WORKING';
}
