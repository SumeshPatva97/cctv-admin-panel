import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type { DashboardSummary, IsoDate } from '@/types/api';

/** `GET /dashboard/summary`. `date` omitted = today in the organization timezone (decided by the API). */
export function useDashboardSummary(date: IsoDate | undefined) {
  return useQuery({
    queryKey: qk.dashboard.custom('summary', date ?? 'today'),
    queryFn: ({ signal }) => api.get<DashboardSummary>('/dashboard/summary', { query: { date }, signal }),
    // Realtime events invalidate this; polling is only a safety net.
    refetchInterval: 60_000,
  });
}
