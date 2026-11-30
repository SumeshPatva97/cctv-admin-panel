import type { OrgTime } from '@/state/auth';
import type {
  AttendanceEventType,
  AttendanceSource,
  AttendanceState,
  BreakType,
  CorrectionChange,
} from '@/types/api';

/** `07:45:09` — for live timers. */
export function formatClock(totalSeconds: number): string {
  const value = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const seconds = value % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

export const STATE_LABELS: Record<AttendanceState, string> = {
  NOT_STARTED: 'Not checked in',
  WORKING: 'Working',
  ON_BREAK: 'On break',
  COMPLETED: 'Checked out',
};

export const BREAK_TYPE_LABELS: Record<BreakType, string> = { REST: 'Rest break', MEAL: 'Meal break', OTHER: 'Other break' };

export const BREAK_TYPE_OPTIONS = (Object.keys(BREAK_TYPE_LABELS) as BreakType[]).map((value) => ({
  value,
  label: BREAK_TYPE_LABELS[value],
}));

export const EVENT_LABELS: Record<AttendanceEventType, string> = {
  CHECK_IN: 'Checked in',
  CHECK_OUT: 'Checked out',
  BREAK_START: 'Break started',
  BREAK_END: 'Break ended',
  ADMIN_ADJUSTMENT: 'Record adjusted',
};

export const SOURCE_LABELS: Record<AttendanceSource, string> = {
  EMPLOYEE_MANUAL: 'Employee',
  ADMIN_MANUAL: 'Administrator',
  SYSTEM: 'System',
};

export const CHANGE_TYPE_LABELS: Record<CorrectionChange['type'], string> = {
  ADD_SESSION: 'Add a work session',
  EDIT_SESSION: 'Change a work session',
  VOID_SESSION: 'Remove a work session',
  EDIT_BREAK: 'Change a break',
};

/** One sentence describing a requested change, with times in the organization timezone. */
export function describeChange(change: CorrectionChange, orgTime: OrgTime): string {
  const range = (start?: string, end?: string) =>
    [start ? `start ${orgTime.dateTime(start)}` : null, end ? `end ${orgTime.dateTime(end)}` : null]
      .filter(Boolean)
      .join(', ');
  switch (change.type) {
    case 'ADD_SESSION':
      return `Add a session from ${orgTime.dateTime(change.startedAt)} to ${orgTime.dateTime(change.endedAt)}`;
    case 'EDIT_SESSION':
      return `Change session: ${range(change.startedAt, change.endedAt) || 'no time given'}`;
    case 'VOID_SESSION':
      return 'Remove the work session';
    case 'EDIT_BREAK':
      return `Change break: ${range(change.startedAt, change.endedAt) || 'no time given'}`;
  }
}
