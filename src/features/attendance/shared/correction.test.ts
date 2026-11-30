import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';
import { describe, expect, it } from 'vitest';
import type { WorkSession } from '@/types/api';
import { buildCorrection, emptyCorrectionValues, type CorrectionContext, type CorrectionFormValues } from './correction';

const TZ = 'Asia/Kolkata';
const DATE = '2026-11-27';
const at = (time: string, date = DATE) => fromZonedTime(`${date}T${time}:00`, TZ).toISOString();

const session = (id: string, start: string, end: string | null, extra: Partial<WorkSession> = {}): WorkSession => ({
  id,
  startedAt: at(start),
  endedAt: end ? at(end) : null,
  source: 'EMPLOYEE_MANUAL',
  siteId: null,
  voidedAt: null,
  durationSeconds: null,
  breaks: [],
  ...extra,
});

const morning = session('s1', '09:00', '12:00', {
  breaks: [{ id: 'b1', workSessionId: 's1', breakType: 'REST', startedAt: at('10:00'), endedAt: at('10:15'), durationSeconds: 900 }],
});
const afternoon = session('s2', '13:00', '17:30');

const context = (sessions: WorkSession[] = [morning, afternoon], now = at('09:00', '2026-11-30')): CorrectionContext => ({
  sessions,
  nowMs: Date.parse(now),
  toIso: (date, time) => fromZonedTime(`${date}T${time}:00`, TZ).toISOString(),
  toLocal: (iso) => ({ date: formatInTimeZone(iso, TZ, 'yyyy-MM-dd'), time: formatInTimeZone(iso, TZ, 'HH:mm') }),
});

const values = (overrides: Partial<CorrectionFormValues>): CorrectionFormValues => ({
  ...emptyCorrectionValues(DATE),
  reason: 'Forgot to check out at the gate.',
  ...overrides,
});

const errorsOf = (input: Partial<CorrectionFormValues>, ctx = context()) => {
  const result = buildCorrection(values(input), ctx);
  return result.ok ? {} : result.errors;
};

describe('correction rules — reason', () => {
  it('requires 5 to 500 characters (trimmed)', () => {
    const base = { type: 'VOID_SESSION', sessionId: 's1' } as const;
    expect(errorsOf({ ...base, reason: '  ok ' }).reason).toMatch(/at least 5 characters/);
    expect(errorsOf({ ...base, reason: 'x'.repeat(501) }).reason).toMatch(/at most 500 characters/);
    expect(errorsOf({ ...base, reason: 'x'.repeat(500) }).reason).toBeUndefined();
  });
});

describe('correction rules — ADD_SESSION', () => {
  const add = (start: string, end: string, extra: Partial<CorrectionFormValues> = {}) =>
    ({ type: 'ADD_SESSION', startTime: start, endTime: end, ...extra }) as const;

  it('builds the change with times converted from the organization timezone', () => {
    const result = buildCorrection(values(add('18:00', '19:30')), context());
    expect(result).toEqual({
      ok: true,
      reason: 'Forgot to check out at the gate.',
      change: { type: 'ADD_SESSION', startedAt: '2026-11-27T12:30:00.000Z', endedAt: '2026-11-27T14:00:00.000Z' },
    });
  });

  it('requires both times', () => {
    expect(errorsOf(add('', ''))).toMatchObject({ startTime: 'Enter the start time', endTime: 'Enter the end time' });
  });

  it('rejects an end that is not after the start', () => {
    expect(errorsOf(add('19:00', '18:00')).endTime).toBe('The end must be after the start');
    expect(errorsOf(add('18:00', '18:00')).endTime).toBe('The end must be after the start');
  });

  it('rejects times in the future', () => {
    const now = at('18:30');
    expect(errorsOf(add('18:00', '19:00'), context([morning, afternoon], now)).endTime).toBe('This time is in the future');
  });

  it('rejects sessions longer than 24 hours but allows an overnight session', () => {
    expect(errorsOf(add('18:00', '18:30', { endDate: '2026-11-28' }), context([])).endTime).toBe(
      'A work session cannot be longer than 24 hours',
    );
    expect(errorsOf(add('22:00', '06:00', { endDate: '2026-11-28' }), context([]))).toEqual({});
  });

  it('rejects an overlap with another session, ignoring voided ones', () => {
    expect(errorsOf(add('11:30', '12:30')).startTime).toBe('This overlaps another work session on the same day');
    const voided = { ...morning, voidedAt: at('20:00') };
    expect(errorsOf(add('11:30', '12:30'), context([voided, afternoon]))).toEqual({});
    // Touching the end of another session is not an overlap.
    expect(errorsOf(add('12:00', '13:00'))).toEqual({});
  });
});

describe('correction rules — EDIT_SESSION', () => {
  const edit = (start: string, end: string, sessionId = 's2') =>
    ({ type: 'EDIT_SESSION', sessionId, startTime: start, endTime: end }) as const;

  it('requires choosing a session', () => {
    expect(errorsOf({ type: 'EDIT_SESSION', startTime: '13:00', endTime: '18:00' }).sessionId).toBe(
      'Choose the work session to change',
    );
  });

  it('sends only the fields that changed', () => {
    const result = buildCorrection(values(edit('13:00', '18:15')), context());
    expect(result).toMatchObject({ ok: true, change: { type: 'EDIT_SESSION', workSessionId: 's2', endedAt: at('18:15') } });
    expect(result.ok && 'startedAt' in result.change).toBe(false);
  });

  it('rejects a submission that changes nothing', () => {
    expect(errorsOf(edit('13:00', '17:30')).startTime).toBe('Change the start or the end time');
  });

  it('applies the range rules against the other sessions (not itself)', () => {
    expect(errorsOf(edit('11:00', '17:30')).startTime).toBe('This overlaps another work session on the same day');
    expect(errorsOf(edit('13:30', '13:10')).endTime).toBe('The end must be after the start');
    expect(errorsOf(edit('12:30', '17:30'))).toEqual({});
  });

  it('lets an open session keep its missing end', () => {
    const open = session('s3', '09:00', null);
    const result = buildCorrection(values({ ...edit('08:45', '', 's3') }), context([open], at('11:00')));
    expect(result).toMatchObject({ ok: true, change: { type: 'EDIT_SESSION', workSessionId: 's3', startedAt: at('08:45') } });
  });
});

describe('correction rules — VOID_SESSION', () => {
  it('requires choosing a session that is not already voided', () => {
    expect(errorsOf({ type: 'VOID_SESSION' }).sessionId).toBe('Choose the work session to remove');
    const voided = { ...morning, voidedAt: at('20:00') };
    expect(errorsOf({ type: 'VOID_SESSION', sessionId: 's1' }, context([voided])).sessionId).toBeDefined();
    expect(buildCorrection(values({ type: 'VOID_SESSION', sessionId: 's1' }), context())).toMatchObject({
      ok: true,
      change: { type: 'VOID_SESSION', workSessionId: 's1' },
    });
  });
});

describe('correction rules — EDIT_BREAK', () => {
  const edit = (start: string, end: string) => ({ type: 'EDIT_BREAK', breakId: 'b1', startTime: start, endTime: end }) as const;

  it('requires choosing a break', () => {
    expect(errorsOf({ type: 'EDIT_BREAK', startTime: '10:00', endTime: '10:20' }).breakId).toBe('Choose the break to change');
  });

  it('sends only the changed fields', () => {
    expect(buildCorrection(values(edit('10:00', '10:30')), context())).toMatchObject({
      ok: true,
      change: { type: 'EDIT_BREAK', breakId: 'b1', endedAt: at('10:30') },
    });
  });

  it('keeps the break inside its work session and ordered', () => {
    expect(errorsOf(edit('08:30', '10:15')).startTime).toBe('A break must be inside its work session');
    expect(errorsOf(edit('10:00', '12:30')).startTime).toBe('A break must be inside its work session');
    expect(errorsOf(edit('10:20', '10:15')).endTime).toBe('The end must be after the start');
    expect(errorsOf(edit('10:00', '10:15')).startTime).toBe('Change the start or the end time');
  });
});
