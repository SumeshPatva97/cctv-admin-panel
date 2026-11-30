import { useMemo } from 'react';
import { addCalendarDays, calendarDaysBetween } from '@/lib/datetime';
import { useOrgTime } from '@/state/auth';
import type { IsoDate } from '@/types/api';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface RangeCheck {
  from: IsoDate;
  to: IsoDate;
  /** Message when the range cannot be queried; `null` when it is fine. */
  error: string | null;
}

/** Default "last N days" range ending today, in the organization timezone. */
export function useDefaultRange(days: number): { from: IsoDate; to: IsoDate; today: IsoDate } {
  const orgTime = useOrgTime();
  const today = orgTime.today();
  return useMemo(() => ({ from: addCalendarDays(today, -(days - 1)), to: today, today }), [today, days]);
}

/** Validate a from/to pair (both required, ordered, optionally limited to `maxDays`). */
export function checkRange(from: string, to: string, maxDays?: number): RangeCheck {
  let error: string | null = null;
  if (!DATE.test(from) || !DATE.test(to)) error = 'Choose a start and an end date.';
  else if (from > to) error = 'The start date must not be after the end date.';
  else if (maxDays !== undefined && calendarDaysBetween(from, to) + 1 > maxDays) {
    error = `Choose a range of at most ${maxDays} days.`;
  }
  return { from, to, error };
}
