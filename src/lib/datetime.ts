import { addDays, differenceInCalendarDays, parseISO } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { IsoDate, IsoDateTime } from '@/types/api';

/**
 * Date/time helpers. Everything the user sees is rendered in an explicit IANA timezone
 * (the organization's, from `Me.organization.timezone`) — never the browser's.
 * Components should normally use `useOrgTime()` which binds these to that timezone.
 */

export const DATE_FORMAT = 'd MMM yyyy';
export const TIME_FORMAT = 'HH:mm';
export const DATE_TIME_FORMAT = 'd MMM yyyy, HH:mm';

type Instant = IsoDateTime | Date | number;

function toDate(value: Instant): Date {
  return typeof value === 'string' ? parseISO(value) : new Date(value);
}

function isValid(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

/** Format an instant in `timezone` using a date-fns pattern. Returns `—` for empty/invalid input. */
export function formatInstant(
  value: Instant | null | undefined,
  timezone: string,
  pattern = DATE_TIME_FORMAT,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = toDate(value);
  if (!isValid(date)) return '—';
  return formatInTimeZone(date, timezone, pattern);
}

/** Format a calendar date (`YYYY-MM-DD`). Calendar dates have no timezone and are never shifted. */
export function formatCalendarDate(value: IsoDate | null | undefined, pattern = DATE_FORMAT): string {
  if (!value) return '—';
  const date = parseISO(`${value.slice(0, 10)}T00:00:00Z`);
  if (!isValid(date)) return '—';
  return formatInTimeZone(date, 'UTC', pattern);
}

/** Today's calendar date (`YYYY-MM-DD`) in `timezone`. */
export function todayInTimeZone(timezone: string, now: Instant = Date.now()): IsoDate {
  return formatInTimeZone(toDate(now), timezone, 'yyyy-MM-dd');
}

/** Add days to a calendar date. */
export function addCalendarDays(date: IsoDate, days: number): IsoDate {
  return formatInTimeZone(addDays(parseISO(`${date}T00:00:00Z`), days), 'UTC', 'yyyy-MM-dd');
}

/** Whole days from `from` to `to` (calendar dates). */
export function calendarDaysBetween(from: IsoDate, to: IsoDate): number {
  return differenceInCalendarDays(parseISO(`${to}T00:00:00Z`), parseISO(`${from}T00:00:00Z`));
}

/** The UTC instant of a local wall-clock date + time in `timezone` (for building API timestamps). */
export function zonedDateTimeToIso(date: IsoDate, time: string, timezone: string): IsoDateTime {
  return fromZonedTime(`${date}T${time.length === 5 ? `${time}:00` : time}`, timezone).toISOString();
}

/** `3h 05m`, `45m`, `0m`. */
export function formatDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) return '—';
  const sign = totalSeconds < 0 ? '-' : '';
  const minutes = Math.floor(Math.abs(totalSeconds) / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${sign}${hours}h ${String(rest).padStart(2, '0')}m` : `${sign}${rest}m`;
}

/** `just now`, `5 min ago`, `3 h ago`, otherwise the date-time in `timezone`. */
export function formatRelative(
  value: Instant | null | undefined,
  timezone: string,
  now: Instant = Date.now(),
): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = toDate(value);
  if (!isValid(date)) return '—';
  const seconds = Math.round((toDate(now).getTime() - date.getTime()) / 1000);
  if (seconds < 0) return formatInstant(date, timezone);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatInstant(date, timezone);
}

/** Short timezone label for an instant, e.g. `GMT+5:30`. */
export function timeZoneLabel(timezone: string, at: Instant = Date.now()): string {
  try {
    return formatInTimeZone(toDate(at), timezone, 'zzz');
  } catch {
    return timezone;
  }
}

/** All IANA timezones known to the runtime (for timezone pickers). */
export function listTimeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const zones = typeof supported === 'function' ? supported.call(Intl, 'timeZone') : [];
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
}

export function isValidTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
