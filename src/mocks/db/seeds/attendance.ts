import { fromZonedTime } from 'date-fns-tz';
import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import type { AttendanceEventType, AttendanceSource, BreakType, CorrectionChange, CorrectionStatus } from '@/types/api';
import { USER_IDS, employeeId } from '../ids';
import { defineCollection, onDbReset, seedId } from '../store';
import { getOrganization, sites } from './identity';
import { assignmentOn, employees, shifts, type EmployeeRow, type ShiftRow } from './workforce';

/* Synthetic attendance data: days, work sessions, breaks, events and correction requests. */

export interface DayRow {
  id: string;
  employeeId: string;
  localWorkDate: string;
  timezone: string;
  /** Shift assigned on the work date (snapshot at creation). */
  shiftId: string | null;
  flaggedForReview: boolean;
  flagReason: string | null;
  hasAdjustments: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRow {
  id: string;
  dayId: string;
  employeeId: string;
  startedAt: string;
  endedAt: string | null;
  source: AttendanceSource;
  siteId: string | null;
  voidedAt: string | null;
}

export interface BreakRow {
  id: string;
  workSessionId: string;
  employeeId: string;
  breakType: BreakType;
  startedAt: string;
  endedAt: string | null;
}

export interface EventRow {
  id: string;
  dayId: string;
  employeeId: string;
  eventType: AttendanceEventType;
  occurredAt: string;
  receivedAt: string;
  clientReportedAt: string | null;
  source: AttendanceSource;
  actorUserId: string | null;
  note: string | null;
  metadata: Record<string, unknown> | null;
}

export interface CorrectionRow {
  id: string;
  employeeId: string;
  attendanceDayId: string | null;
  localWorkDate: string;
  requestedChange: CorrectionChange;
  reason: string;
  status: CorrectionStatus;
  requestedByUserId: string;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Mock server clock                                                    */
/* ------------------------------------------------------------------ */

let clockSkewMs = 0;

/**
 * The mock API's clock. Tests can skew it against the browser clock to prove the UI follows
 * `serverTime` rather than the device's own time.
 */
export const mockClock = {
  now: () => Date.now() + clockSkewMs,
  iso: () => new Date(Date.now() + clockSkewMs).toISOString(),
  setSkew(ms: number) {
    clockSkewMs = ms;
  },
};

/* ------------------------------------------------------------------ */
/* Time helpers                                                         */
/* ------------------------------------------------------------------ */

export function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

/** Epoch ms of a local wall-clock time on a calendar date in `timezone`. */
export function zonedMs(date: string, time: string, timezone: string): number {
  return fromZonedTime(`${date}T${time}:00`, timezone).getTime();
}

export function timezoneOf(employee: Pick<EmployeeRow, 'siteId'>): string {
  return sites.get(employee.siteId)?.timezone ?? getOrganization().timezone;
}

/** The shift an employee is scheduled to work on `date` (assignment + work day), if any. */
export function scheduledShift(employee: EmployeeRow, date: string): ShiftRow | null {
  const assignment = assignmentOn(employee.id, date);
  const shift = assignment ? shifts.get(assignment.shiftId) : undefined;
  return shift && shift.workDays.includes(isoWeekday(date)) ? shift : null;
}

/** Start and end instants of a shift on a work date. */
export function shiftWindow(shift: ShiftRow, date: string, timezone: string): { start: number; end: number } {
  const start = zonedMs(date, shift.startLocalTime, timezone);
  const endDate = shift.isOvernight ? addCalendarDays(date, 1) : date;
  return { start, end: zonedMs(endDate, shift.endLocalTime, timezone) };
}

/* ------------------------------------------------------------------ */
/* Seed generation                                                      */
/* ------------------------------------------------------------------ */

interface Bundle {
  days: DayRow[];
  sessions: SessionRow[];
  breaks: BreakRow[];
  events: EventRow[];
  corrections: CorrectionRow[];
}

const HISTORY_DAYS = 35;
const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

function hash(a: number, b: number): number {
  let h = (a * 73_856_093) ^ (b * 19_349_663);
  h = (h ^ (h >>> 13)) * 1_274_126_177;
  return Math.abs(h ^ (h >>> 16));
}

function generate(): Bundle {
  const bundle: Bundle = { days: [], sessions: [], breaks: [], events: [], corrections: [] };
  const now = mockClock.now();
  let counter = 0;
  const next = (namespace: number) => seedId(namespace, ++counter);

  employees.all().forEach((employee, index) => {
    if (employee.status !== 'ACTIVE') return;
    const timezone = timezoneOf(employee);
    const today = todayInTimeZone(timezone, now);

    for (let back = HISTORY_DAYS; back >= 0; back--) {
      const date = addCalendarDays(today, -back);
      const shift = scheduledShift(employee, date);
      if (!shift) continue;

      const h = hash(index + 1, Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000));
      if (h % 13 === 0) continue; // absent that day
      // Seed logins start today with a clean slate so the check-in flow can be exercised.
      if (back === 0 && employee.userId) continue;

      const window = shiftWindow(shift, date, timezone);
      const late = h % 7 === 1;
      const start = window.start + (late ? shift.lateGraceMinutes + 4 + (h % 5) * 7 : -(h % 9)) * MINUTE;
      if (start > now) continue; // has not arrived yet

      const forgot = back > 1 && back < 12 && h % 41 === 5;
      const plannedEnd = window.end + ((h % 11) - 3) * MINUTE + (forgot ? 6 * 60 * MINUTE : 0);
      const end = plannedEnd <= now ? plannedEnd : null;

      const dayId = next(0xc);
      const sessionId = next(0xd);
      const actorUserId = employee.userId;
      bundle.days.push({
        id: dayId,
        employeeId: employee.id,
        localWorkDate: date,
        timezone,
        shiftId: shift.id,
        flaggedForReview: forgot,
        flagReason: forgot ? 'Work session longer than 12 hours' : null,
        hasAdjustments: false,
        createdAt: iso(start),
        updatedAt: iso(end ?? start),
      });
      bundle.sessions.push({
        id: sessionId,
        dayId,
        employeeId: employee.id,
        startedAt: iso(start),
        endedAt: end === null ? null : iso(end),
        source: 'EMPLOYEE_MANUAL',
        siteId: employee.siteId,
        voidedAt: null,
      });

      const event = (eventType: AttendanceEventType, at: number) =>
        bundle.events.push({
          id: next(0xe),
          dayId,
          employeeId: employee.id,
          eventType,
          occurredAt: iso(at),
          receivedAt: iso(at),
          clientReportedAt: iso(at - 800),
          source: 'EMPLOYEE_MANUAL',
          actorUserId,
          note: null,
          metadata: null,
        });
      event('CHECK_IN', start);

      const addBreak = (breakType: BreakType, from: number, minutes: number) => {
        if (from > now) return;
        const to = from + minutes * MINUTE;
        const closed = to <= now && (end === null || to <= end);
        bundle.breaks.push({
          id: next(0xf),
          workSessionId: sessionId,
          employeeId: employee.id,
          breakType,
          startedAt: iso(from),
          endedAt: closed ? iso(to) : end === null ? null : iso(end),
        });
        event('BREAK_START', from);
        if (closed) event('BREAK_END', to);
      };
      if (h % 3 === 0) addBreak('REST', start + (110 + (h % 15)) * MINUTE, 10 + (h % 6));
      addBreak('MEAL', start + (235 + (h % 25)) * MINUTE, 30 + (h % 16));

      if (end !== null) event('CHECK_OUT', end);
    }
  });

  bundle.events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

  /* A handful of correction requests in different states. */
  // Only sessions that ended a while ago: the requests below move an end time by up to 40
  // minutes, and a change that reaches into the future can never be approved — whatever the
  // time of day the seed is generated at.
  const settledBefore = now - 2 * 60 * MINUTE;
  const latestCompleted = (employeeNumber: number, skip = 0) => {
    const id = employeeId(employeeNumber);
    const own = bundle.days
      .filter((day) => day.employeeId === id)
      .filter((day) =>
        bundle.sessions.some(
          (session) => session.dayId === day.id && session.endedAt !== null && Date.parse(session.endedAt) <= settledBefore,
        ),
      )
      .sort((a, b) => b.localWorkDate.localeCompare(a.localWorkDate));
    const day = own[skip];
    const session = day ? bundle.sessions.find((row) => row.dayId === day.id) : undefined;
    return day && session ? { day, session } : null;
  };
  const request = (
    employeeNumber: number,
    requestedBy: string,
    build: (target: { day: DayRow; session: SessionRow }) => CorrectionChange,
    reason: string,
    status: CorrectionStatus = 'PENDING',
    skip = 0,
  ) => {
    const target = latestCompleted(employeeNumber, skip);
    if (!target) return;
    const createdAt = iso(now - (bundle.corrections.length + 1) * 95 * MINUTE);
    const reviewed = status === 'APPROVED' || status === 'REJECTED';
    bundle.corrections.push({
      id: seedId(0xa, bundle.corrections.length + 1),
      employeeId: employeeId(employeeNumber),
      attendanceDayId: target.day.id,
      localWorkDate: target.day.localWorkDate,
      requestedChange: build(target),
      reason,
      status,
      requestedByUserId: requestedBy,
      reviewedByUserId: reviewed ? USER_IDS.admin : null,
      reviewedAt: reviewed ? iso(now - 30 * MINUTE) : null,
      reviewNote: status === 'REJECTED' ? 'The door log shows the original time is correct.' : null,
      createdAt,
      updatedAt: createdAt,
    });
  };
  const shiftEnd = (target: { session: SessionRow }, minutes: number) =>
    iso(Date.parse(target.session.endedAt ?? target.session.startedAt) + minutes * MINUTE);

  // Elena (employee login): one pending, one rejected.
  request(
    4,
    USER_IDS.employee,
    (target) => ({ type: 'EDIT_SESSION', workSessionId: target.session.id, endedAt: shiftEnd(target, 25) }),
    'I stayed late to finish the stock count but checked out from my desk earlier.',
  );
  request(
    4,
    USER_IDS.employee,
    (target) => ({ type: 'EDIT_SESSION', workSessionId: target.session.id, startedAt: iso(Date.parse(target.session.startedAt) - 20 * MINUTE) }),
    'I was on site earlier than my check-in shows.',
    'REJECTED',
    2,
  );
  // Members of the Operations department, which Maya manages (no logins: requested on their behalf by HR).
  request(
    12,
    USER_IDS.admin,
    (target) => ({ type: 'EDIT_SESSION', workSessionId: target.session.id, endedAt: shiftEnd(target, 40) }),
    'Covered the evening delivery; forgot to check out at the gate.',
  );
  request(
    10,
    USER_IDS.admin,
    (target) => ({ type: 'VOID_SESSION', workSessionId: target.session.id }),
    'Checked in by mistake on a day off.',
    'PENDING',
    1,
  );
  // The manager's own request — must never be offered to her for review.
  request(
    2,
    USER_IDS.manager,
    (target) => ({ type: 'EDIT_SESSION', workSessionId: target.session.id, endedAt: shiftEnd(target, 15) }),
    'Board meeting ran past my check-out.',
  );
  // Outside the manager's team (Security).
  request(
    13,
    USER_IDS.admin,
    (target) => ({ type: 'EDIT_SESSION', workSessionId: target.session.id, endedAt: shiftEnd(target, 30) }),
    'Stayed for the handover after an incident.',
  );

  return bundle;
}

let cache: Bundle | null = null;
const bundle = (): Bundle => (cache ??= generate());

onDbReset(() => {
  cache = null;
  clockSkewMs = 0;
});

export const attendanceDays = defineCollection<DayRow>('attendanceDays', () => bundle().days);
export const workSessions = defineCollection<SessionRow>('workSessions', () => bundle().sessions);
export const breaks = defineCollection<BreakRow>('breaks', () => bundle().breaks);
export const attendanceEvents = defineCollection<EventRow>('attendanceEvents', () => bundle().events);
export const corrections = defineCollection<CorrectionRow>('corrections', () => bundle().corrections);
