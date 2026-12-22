import { describe, expect, it } from 'vitest';
import { api, isApiError } from '@/services/api';
import { USER_IDS, employeeId, mockClock, setTestNow, signInAs } from '@/test';
import type { AttendanceDay, AttendanceToday } from '@/types/api';
import { applyChange, performAction, serializeDay, todayOf, workDateFor } from './attendance-engine';
import { attendanceDays, attendanceEvents, workSessions, zonedMs } from './db/seeds/attendance';
import { users } from './db/seeds/identity';
import { employees, shiftAssignments } from './db/seeds/workforce';
import { SHIFT_IDS } from './db/ids';

/**
 * The mock attendance engine is the frontend's executable reading of contract §6. These
 * tests pin down the behaviour the screens were built against.
 */
const HOUR = 3_600_000;
const elena = () => employees.get(employeeId(4))!;
const elenaUser = () => users.get(USER_IDS.employee)!;

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (isApiError(error)) return error;
    throw error;
  }
  throw new Error('Expected the request to fail');
}

describe('mock attendance API — idempotency', () => {
  it('requires a valid Idempotency-Key', async () => {
    signInAs('employee');
    expect(await failure(api.post('/attendance/check-in', {}))).toMatchObject({ status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED' });
    expect(await failure(api.post('/attendance/check-in', {}, { idempotencyKey: 'short' }))).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  });

  it('replays the original response for the same key and body, without a second event', async () => {
    signInAs('employee');
    const body = { clientTime: '2026-11-30T03:30:00.000Z' };
    const first = await api.post<AttendanceToday>('/attendance/check-in', body, { idempotencyKey: 'key-0000-0001' });
    const again = await api.post<AttendanceToday>('/attendance/check-in', body, { idempotencyKey: 'key-0000-0001' });

    expect(again).toEqual(first);
    expect(first).toMatchObject({ state: 'WORKING', allowedActions: ['BREAK_START', 'CHECK_OUT'] });
    expect(workSessions.filter((session) => session.dayId === first.day!.id)).toHaveLength(1);
    expect(attendanceEvents.filter((event) => event.dayId === first.day!.id)).toHaveLength(1);
  });

  it('rejects the same key with a different body, and a fresh key in the wrong state', async () => {
    signInAs('employee');
    await api.post('/attendance/check-in', {}, { idempotencyKey: 'key-0000-0002' });
    expect(await failure(api.post('/attendance/check-in', { note: 'x' }, { idempotencyKey: 'key-0000-0002' }))).toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    expect(await failure(api.post('/attendance/check-in', {}, { idempotencyKey: 'key-0000-0003' }))).toMatchObject({
      status: 409,
      code: 'INVALID_STATE_TRANSITION',
    });
    expect(await failure(api.post('/attendance/breaks/end', {}, { idempotencyKey: 'key-0000-0004' }))).toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
      message: 'You are not on a break.',
    });
  });
});

describe('mock attendance engine — totals and work date', () => {
  it('deducts unpaid breaks and paid time beyond the cap (Day Shift: rest paid up to 30 min)', () => {
    // The scenario spans six hours of one work day, so it needs an afternoon: started between
    // 01:00 and 06:00 local time it would straddle midnight and "today" would be the next,
    // still empty, day (which is what failed whenever the suite ran early in the morning).
    setTestNow(zonedMs('2026-11-25', '16:00', 'Asia/Kolkata'));
    const start = mockClock.now() - 6 * HOUR;
    mockClock.setSkew(-6 * HOUR);
    performAction(elena(), elenaUser(), 'CHECK_IN', {});
    mockClock.setSkew(-5 * HOUR);
    performAction(elena(), elenaUser(), 'BREAK_START', { breakType: 'REST' });
    mockClock.setSkew(-5 * HOUR + 45 * 60_000); // 45 min paid type: 15 min over the cap
    performAction(elena(), elenaUser(), 'BREAK_END', {});
    mockClock.setSkew(-3 * HOUR);
    performAction(elena(), elenaUser(), 'BREAK_START', { breakType: 'MEAL' });
    mockClock.setSkew(-2.5 * HOUR); // 30 min unpaid
    performAction(elena(), elenaUser(), 'BREAK_END', {});
    mockClock.setSkew(-1 * HOUR);
    const today = performAction(elena(), elenaUser(), 'CHECK_OUT', {});

    expect(today.state).toBe('COMPLETED');
    expect(today.allowedActions).toEqual(['CHECK_IN']);
    expect(Math.abs(Date.parse(today.day!.firstCheckInAt!) - start)).toBeLessThan(2000);
    const day = today.day as AttendanceDay;
    expect(Math.round(day.grossWorkSeconds / 60)).toBe(300);
    expect(Math.round(day.breakSeconds / 60)).toBe(75);
    expect(Math.round(day.deductedBreakSeconds / 60)).toBe(45); // 30 unpaid + 15 over the cap
    expect(Math.round(day.netWorkSeconds / 60)).toBe(255);
    expect(today.liveNetWorkSeconds).toBe(day.netWorkSeconds);
  });

  it('assigns a post-midnight check-in to the previous day while an overnight shift is running', () => {
    const employee = elena();
    // Put Elena on the night shift (22:00–06:00, Mon–Sat) from long ago.
    for (const assignment of shiftAssignments.filter((row) => row.employeeId === employee.id)) {
      shiftAssignments.update(assignment.id, { shiftId: SHIFT_IDS.night, effectiveFrom: '2026-01-01', effectiveTo: null });
    }
    const tz = 'Asia/Kolkata';
    // Tuesday 2026-11-24 22:00 → Wednesday 06:00.
    expect(workDateFor(employee, zonedMs('2026-11-25', '01:30', tz))).toBe('2026-11-24');
    expect(workDateFor(employee, zonedMs('2026-11-25', '05:59', tz))).toBe('2026-11-24');
    expect(workDateFor(employee, zonedMs('2026-11-25', '06:01', tz))).toBe('2026-11-25');
    expect(workDateFor(employee, zonedMs('2026-11-24', '21:40', tz))).toBe('2026-11-24');
    // Sunday night is not a work day for this shift, so Monday 01:30 belongs to Monday.
    expect(workDateFor(employee, zonedMs('2026-11-23', '01:30', tz))).toBe('2026-11-23');
  });

  it('records an adjustment with before/after and never deletes history', () => {
    // Two hours of one work day (see above: not across midnight).
    setTestNow(zonedMs('2026-11-25', '14:00', 'Asia/Kolkata'));
    performAction(elena(), elenaUser(), 'CHECK_IN', {});
    mockClock.setSkew(2 * HOUR);
    const today = performAction(elena(), elenaUser(), 'CHECK_OUT', {});
    const session = workSessions.find((row) => row.dayId === today.day!.id)!;
    const before = attendanceEvents.filter((event) => event.dayId === today.day!.id).length;

    const admin = users.get(USER_IDS.admin)!;
    const day = applyChange(elena(), { type: 'VOID_SESSION', workSessionId: session.id }, admin, 'Checked in by mistake');

    const events = attendanceEvents.filter((event) => event.dayId === day.id);
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({
      eventType: 'ADMIN_ADJUSTMENT',
      source: 'ADMIN_MANUAL',
      actorUserId: USER_IDS.admin,
      note: 'Checked in by mistake',
      metadata: { reason: 'Checked in by mistake', before: { voidedAt: null }, change: { type: 'VOID_SESSION' } },
    });
    const serialized = serializeDay(attendanceDays.get(day.id)!);
    expect(serialized).toMatchObject({ hasAdjustments: true, netWorkSeconds: 0, grossWorkSeconds: 0 });
    expect(todayOf(elena()).state).toBe('NOT_STARTED');
  });
});
