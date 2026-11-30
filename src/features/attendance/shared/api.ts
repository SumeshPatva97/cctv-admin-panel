import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk, type ResourceKeys } from '@/services/query/queryKeys';
import type {
  AdjustmentRequest,
  AttendanceAction,
  AttendanceDayDetail,
  AttendanceSummary,
  AttendanceToday,
  CorrectionRequest,
  CreateCorrectionRequest,
  IsoDate,
} from '@/types/api';

/**
 * `AttendanceToday` plus the monotonic timestamp at which the response arrived. Live timers
 * are computed as `serverTime + (performance.now() - receivedAtPerf)`, so they follow the
 * server clock and are immune to a wrong or changing device clock.
 */
export type TodaySnapshot = AttendanceToday & { receivedAtPerf: number };

export function withReceipt(today: AttendanceToday): TodaySnapshot {
  return { ...today, receivedAtPerf: performance.now() };
}

export const attendanceKeys = {
  today: qk.attendance.custom('me', 'today'),
  summary: (from: IsoDate, to: IsoDate) => qk.attendance.custom('me', 'summary', from, to),
  myList: qk.attendance.custom('me', 'list'),
  day: (id: string) => qk.attendance.detail(id),
};

export function useAttendanceToday() {
  return useQuery({
    queryKey: attendanceKeys.today,
    queryFn: async ({ signal }) => withReceipt(await api.get<AttendanceToday>('/attendance/me/today', { signal })),
    // Resync with the server clock regularly; focus/visibility/reconnect and the
    // `attendance.updated` realtime event also refetch this query.
    refetchInterval: 60_000,
    staleTime: 0,
  });
}

export function useAttendanceDay(attendanceId: string | undefined) {
  return useQuery({
    queryKey: attendanceKeys.day(attendanceId ?? ''),
    queryFn: ({ signal }) => api.get<AttendanceDayDetail>(`/attendance/${attendanceId}`, { signal }),
    enabled: Boolean(attendanceId),
  });
}

export function useAttendanceSummary(from: IsoDate, to: IsoDate, enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.summary(from, to),
    queryFn: ({ signal }) => api.get<AttendanceSummary>('/attendance/me/summary', { query: { from, to }, signal }),
    enabled,
  });
}

export const ACTION_PATHS: Record<AttendanceAction, string> = {
  CHECK_IN: '/attendance/check-in',
  CHECK_OUT: '/attendance/check-out',
  BREAK_START: '/attendance/breaks/start',
  BREAK_END: '/attendance/breaks/end',
};

export const attendanceApi = {
  adjust: (body: AdjustmentRequest) => api.post<AttendanceDayDetail>('/attendance/adjustments', body),
  createCorrection: (body: CreateCorrectionRequest) => api.post<CorrectionRequest>('/attendance/corrections', body),
  approveCorrection: (id: string, note?: string) =>
    api.post<CorrectionRequest>(`/attendance/corrections/${id}/approve`, note ? { note } : {}),
  rejectCorrection: (id: string, note: string) =>
    api.post<CorrectionRequest>(`/attendance/corrections/${id}/reject`, { note }),
  cancelCorrection: (id: string) => api.post<CorrectionRequest>(`/attendance/corrections/${id}/cancel`),
};

/**
 * Resource keys for a list that shares a resource (and therefore its invalidation) with
 * other lists but must not share cache entries with them, e.g. `/attendance/me` vs
 * `/attendance`, or the individual reports.
 */
export function scopedListKeys<Name extends string>(base: ResourceKeys<Name>, scope: string): ResourceKeys<Name> {
  return { ...base, list: (params?: unknown) => [base.all[0], 'list', { scope, params: params ?? {} }] as const };
}

export const myAttendanceKeys = scopedListKeys(qk.attendance, 'me');
