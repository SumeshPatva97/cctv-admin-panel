import { useContext, useMemo } from 'react';
import {
  DATE_FORMAT,
  DATE_TIME_FORMAT,
  TIME_FORMAT,
  formatCalendarDate,
  formatInstant,
  formatRelative,
  timeZoneLabel,
  todayInTimeZone,
  zonedDateTimeToIso,
} from '@/lib/datetime';
import type { IsoDate, IsoDateTime, Me, PermissionKey } from '@/types/api';
import { AuthContext, type AuthContextValue } from './AuthContext';

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

/** The signed-in user. Only call below `<RequireAuth>` (throws otherwise). */
export function useCurrentUser(): Me {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser must be used inside an authenticated route');
  return user;
}

export interface Permissions {
  /** True when the user holds the permission. A UI hint only — the API is the authority. */
  can: (permission: PermissionKey) => boolean;
  /** True when the user holds at least one of the permissions (or the list is empty). */
  canAny: (permissions: readonly PermissionKey[]) => boolean;
  canAll: (permissions: readonly PermissionKey[]) => boolean;
  keys: ReadonlySet<string>;
}

export function buildPermissions(user: Pick<Me, 'permissions'> | null): Permissions {
  const keys = new Set<string>(user?.permissions ?? []);
  return {
    keys,
    can: (permission) => keys.has(permission),
    canAny: (permissions) =>
      permissions.length === 0 || permissions.some((permission) => keys.has(permission)),
    canAll: (permissions) => permissions.every((permission) => keys.has(permission)),
  };
}

export function usePermissions(): Permissions {
  const { user } = useAuth();
  return useMemo(() => buildPermissions(user), [user]);
}

/** True while the API restricts the account to `/auth/*` (forced password change / MFA enrolment). */
export function isAccountRestricted(user: Pick<Me, 'mustChangePassword' | 'mfaEnrollmentRequired'>): boolean {
  return user.mustChangePassword || user.mfaEnrollmentRequired;
}

const FALLBACK_TIMEZONE = 'UTC';

export interface OrgTime {
  /** The organization's IANA timezone. */
  timezone: string;
  /** e.g. `GMT+5:30` — show next to times when the user's own clock may differ. */
  timezoneLabel: string;
  /** `30 Nov 2026, 14:05` */
  dateTime: (value: IsoDateTime | Date | null | undefined) => string;
  /** `30 Nov 2026` for an instant, in the organization timezone. */
  date: (value: IsoDateTime | Date | null | undefined) => string;
  /** `14:05` */
  time: (value: IsoDateTime | Date | null | undefined) => string;
  /** `5 min ago`, falling back to the full date-time. */
  relative: (value: IsoDateTime | Date | null | undefined) => string;
  /** Format a calendar date (`YYYY-MM-DD`); never timezone-shifted. */
  calendarDate: (value: IsoDate | null | undefined, pattern?: string) => string;
  /** Any date-fns pattern, in the organization timezone. */
  format: (value: IsoDateTime | Date | null | undefined, pattern: string) => string;
  /** Today's calendar date in the organization timezone. */
  today: () => IsoDate;
  /** Local date + `HH:mm` in the organization timezone → UTC ISO timestamp for the API. */
  toIso: (date: IsoDate, time: string) => IsoDateTime;
}

/** Formatting bound to the organization timezone (`Me.organization.timezone`). */
export function useOrgTime(): OrgTime {
  const { user } = useAuth();
  const timezone = user?.organization.timezone || FALLBACK_TIMEZONE;
  return useMemo<OrgTime>(
    () => ({
      timezone,
      timezoneLabel: timeZoneLabel(timezone),
      dateTime: (value) => formatInstant(value, timezone, DATE_TIME_FORMAT),
      date: (value) => formatInstant(value, timezone, DATE_FORMAT),
      time: (value) => formatInstant(value, timezone, TIME_FORMAT),
      relative: (value) => formatRelative(value, timezone),
      calendarDate: (value, pattern) => formatCalendarDate(value, pattern),
      format: (value, pattern) => formatInstant(value, timezone, pattern),
      today: () => todayInTimeZone(timezone),
      toIso: (date, time) => zonedDateTimeToIso(date, time, timezone),
    }),
    [timezone],
  );
}
