import type { CorrectionChange, IsoDate, WorkSession } from '@/types/api';

/**
 * Client-side mirror of the correction rules in contract §6, so people get immediate
 * feedback. The API remains the authority (it also checks overlaps across other days).
 *
 * - times must not be in the future
 * - `endedAt > startedAt`
 * - a session may not overlap another non-voided session of the same employee
 * - a session longer than 24 h is rejected
 * - a break must lie inside its work session
 * - reason 5–500 characters
 */
export interface CorrectionFormValues {
  type: CorrectionChange['type'];
  sessionId: string;
  breakId: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  reason: string;
}

export type CorrectionField = keyof CorrectionFormValues;

export interface CorrectionContext {
  /** Sessions of the selected work day (voided ones are ignored). */
  sessions: readonly WorkSession[];
  /** "Now" in epoch ms (server-aligned where available). */
  nowMs: number;
  /** Local date + `HH:mm` in the organization timezone → ISO timestamp. */
  toIso: (date: IsoDate, time: string) => string;
  /** ISO → `{ date, time }` in the organization timezone (for "did it change?" checks). */
  toLocal: (iso: string) => { date: string; time: string };
}

export type CorrectionResult =
  | { ok: true; change: CorrectionChange; reason: string }
  | { ok: false; errors: Partial<Record<CorrectionField, string>> };

export const REASON_MIN = 5;
export const REASON_MAX = 500;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function emptyCorrectionValues(date: IsoDate, type: CorrectionChange['type'] = 'ADD_SESSION'): CorrectionFormValues {
  return { type, sessionId: '', breakId: '', startDate: date, startTime: '', endDate: date, endTime: '', reason: '' };
}

export function buildCorrection(values: CorrectionFormValues, context: CorrectionContext): CorrectionResult {
  const errors: Partial<Record<CorrectionField, string>> = {};
  const active = context.sessions.filter((session) => !session.voidedAt);
  const reason = values.reason.trim();
  if (reason.length < REASON_MIN) errors.reason = `Explain the reason in at least ${REASON_MIN} characters`;
  else if (reason.length > REASON_MAX) errors.reason = `Use at most ${REASON_MAX} characters`;

  /** Parse a date+time pair; records an error on `timeField` when incomplete or invalid. */
  const instant = (date: string, time: string, dateField: CorrectionField, timeField: CorrectionField, label: string) => {
    if (!DATE.test(date)) {
      errors[dateField] = `Choose the ${label} date`;
      return null;
    }
    if (!TIME.test(time)) {
      errors[timeField] = `Enter the ${label} time`;
      return null;
    }
    const isoValue = context.toIso(date, time);
    const ms = Date.parse(isoValue);
    if (ms > context.nowMs) {
      errors[timeField] = 'This time is in the future';
      return null;
    }
    return { iso: isoValue, ms };
  };

  const checkRange = (start: number, end: number, exceptSessionId: string | null) => {
    if (end <= start) {
      errors.endTime = 'The end must be after the start';
      return;
    }
    if (end - start > DAY_MS) {
      errors.endTime = 'A work session cannot be longer than 24 hours';
      return;
    }
    const overlap = active.find(
      (session) =>
        session.id !== exceptSessionId &&
        Date.parse(session.startedAt) < end &&
        (session.endedAt ? Date.parse(session.endedAt) : context.nowMs) > start,
    );
    if (overlap) errors.startTime = 'This overlaps another work session on the same day';
  };

  const done = (change: CorrectionChange): CorrectionResult =>
    Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, change, reason };

  switch (values.type) {
    case 'ADD_SESSION': {
      const start = instant(values.startDate, values.startTime, 'startDate', 'startTime', 'start');
      const end = instant(values.endDate, values.endTime, 'endDate', 'endTime', 'end');
      if (start && end) checkRange(start.ms, end.ms, null);
      return done({ type: 'ADD_SESSION', startedAt: start?.iso ?? '', endedAt: end?.iso ?? '' });
    }

    case 'EDIT_SESSION': {
      const session = active.find((candidate) => candidate.id === values.sessionId);
      if (!session) {
        errors.sessionId = 'Choose the work session to change';
        return done({ type: 'EDIT_SESSION', workSessionId: '' });
      }
      const start = instant(values.startDate, values.startTime, 'startDate', 'startTime', 'start');
      // An open session has no end yet; leaving the end empty keeps it open.
      const endBlank = !session.endedAt && values.endTime === '';
      const end = endBlank ? null : instant(values.endDate, values.endTime, 'endDate', 'endTime', 'end');
      const currentStart = context.toLocal(session.startedAt);
      const currentEnd = session.endedAt ? context.toLocal(session.endedAt) : null;
      const startChanged = values.startDate !== currentStart.date || values.startTime !== currentStart.time;
      const endChanged = endBlank
        ? false
        : currentEnd === null || values.endDate !== currentEnd.date || values.endTime !== currentEnd.time;
      if (start && (end || endBlank)) {
        if (!startChanged && !endChanged) errors.startTime = 'Change the start or the end time';
        else {
          checkRange(
            startChanged ? start.ms : Date.parse(session.startedAt),
            end ? (endChanged ? end.ms : Date.parse(session.endedAt!)) : context.nowMs,
            session.id,
          );
        }
      }
      return done({
        type: 'EDIT_SESSION',
        workSessionId: session.id,
        ...(startChanged && start ? { startedAt: start.iso } : {}),
        ...(endChanged && end ? { endedAt: end.iso } : {}),
      });
    }

    case 'VOID_SESSION': {
      const session = active.find((candidate) => candidate.id === values.sessionId);
      if (!session) errors.sessionId = 'Choose the work session to remove';
      return done({ type: 'VOID_SESSION', workSessionId: session?.id ?? '' });
    }

    case 'EDIT_BREAK': {
      const session = active.find((candidate) => candidate.breaks.some((item) => item.id === values.breakId));
      const target = session?.breaks.find((item) => item.id === values.breakId);
      if (!session || !target) {
        errors.breakId = 'Choose the break to change';
        return done({ type: 'EDIT_BREAK', breakId: '' });
      }
      const start = instant(values.startDate, values.startTime, 'startDate', 'startTime', 'start');
      const end = instant(values.endDate, values.endTime, 'endDate', 'endTime', 'end');
      const currentStart = context.toLocal(target.startedAt);
      const currentEnd = target.endedAt ? context.toLocal(target.endedAt) : null;
      const startChanged = values.startDate !== currentStart.date || values.startTime !== currentStart.time;
      const endChanged = currentEnd === null || values.endDate !== currentEnd.date || values.endTime !== currentEnd.time;
      if (start && end) {
        const startMs = startChanged ? start.ms : Date.parse(target.startedAt);
        const endMs = endChanged ? end.ms : Date.parse(target.endedAt!);
        const sessionEnd = session.endedAt ? Date.parse(session.endedAt) : context.nowMs;
        if (!startChanged && !endChanged) errors.startTime = 'Change the start or the end time';
        else if (endMs <= startMs) errors.endTime = 'The end must be after the start';
        else if (startMs < Date.parse(session.startedAt) || endMs > sessionEnd) {
          errors.startTime = 'A break must be inside its work session';
        }
      }
      return done({
        type: 'EDIT_BREAK',
        breakId: target.id,
        ...(startChanged && start ? { startedAt: start.iso } : {}),
        ...(endChanged && end ? { endedAt: end.iso } : {}),
      });
    }
  }
}
