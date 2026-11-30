import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  calendarDaysBetween,
  formatCalendarDate,
  formatDuration,
  formatInstant,
  formatRelative,
  isValidTimeZone,
  todayInTimeZone,
  zonedDateTimeToIso,
} from './datetime';

describe('datetime helpers', () => {
  const instant = '2026-11-30T20:15:00.000Z';

  it('formats instants in the given timezone, not the runtime one', () => {
    expect(formatInstant(instant, 'Asia/Kolkata')).toBe('1 Dec 2026, 01:45');
    expect(formatInstant(instant, 'America/New_York')).toBe('30 Nov 2026, 15:15');
    expect(formatInstant(instant, 'UTC', 'HH:mm')).toBe('20:15');
    expect(formatInstant(null, 'UTC')).toBe('—');
    expect(formatInstant('not a date', 'UTC')).toBe('—');
  });

  it('computes "today" per timezone across the date line', () => {
    expect(todayInTimeZone('Asia/Kolkata', instant)).toBe('2026-12-01');
    expect(todayInTimeZone('America/Los_Angeles', instant)).toBe('2026-11-30');
  });

  it('never shifts calendar dates', () => {
    expect(formatCalendarDate('2026-03-01')).toBe('1 Mar 2026');
    expect(formatCalendarDate('2026-12-31', 'EEE, d MMM')).toBe('Thu, 31 Dec');
    expect(formatCalendarDate(null)).toBe('—');
    expect(addCalendarDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addCalendarDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(calendarDaysBetween('2026-11-01', '2026-11-30')).toBe(29);
  });

  it('converts local wall-clock time in a zone to a UTC instant', () => {
    expect(zonedDateTimeToIso('2026-11-30', '09:00', 'Asia/Kolkata')).toBe('2026-11-30T03:30:00.000Z');
    expect(zonedDateTimeToIso('2026-07-01', '09:00', 'Europe/London')).toBe('2026-07-01T08:00:00.000Z');
  });

  it('formats durations and relative times', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(45 * 60)).toBe('45m');
    expect(formatDuration(3 * 3600 + 5 * 60 + 59)).toBe('3h 05m');
    expect(formatDuration(null)).toBe('—');
    const now = Date.parse(instant);
    expect(formatRelative(new Date(now - 20_000), 'UTC', now)).toBe('just now');
    expect(formatRelative(new Date(now - 5 * 60_000), 'UTC', now)).toBe('5 min ago');
    expect(formatRelative(new Date(now - 3 * 3_600_000), 'UTC', now)).toBe('3 h ago');
    expect(formatRelative(new Date(now - 3 * 86_400_000), 'UTC', now)).toBe('27 Nov 2026, 20:15');
  });

  it('validates timezone names', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});
