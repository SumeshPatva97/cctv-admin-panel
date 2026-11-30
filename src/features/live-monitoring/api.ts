import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type { Camera, StreamSession } from '@/types/api';

/**
 * Stream sessions are requested directly (never through the query or mutation cache): the
 * response carries a bearer token that must not be kept anywhere but the player that uses it.
 */
export const streamApi = {
  /** Authorize playback of one camera. Audited by the API (`camera.stream_started`). */
  createSession: (cameraId: string) => api.post<StreamSession>(`/cameras/${cameraId}/stream-session`),
  /** End a session early; the API kicks the viewer at the gateway. */
  revokeSession: (sessionId: string) => api.delete(`/stream-sessions/${sessionId}`),
};

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/**
 * Every camera the user may watch live (`canViewLive`), optionally for one site.
 *
 * The list endpoint has no "viewable" filter and its scope is `cameras:read`, which can be
 * wider than `cameras:view_live`, so the cameras are loaded in full (up to 1 000) and paged
 * here — the grid's page size is 1, 4 or 9 tiles, not an API page.
 */
export function useLiveCameras(siteId: string) {
  return useQuery({
    queryKey: qk.cameras.custom('live', { siteId }),
    queryFn: async ({ signal }) => {
      const cameras: Camera[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const result = await api.list<Camera>('/cameras', {
          query: { page, pageSize: PAGE_SIZE, sort: 'name:asc', siteId },
          signal,
        });
        cameras.push(...result.data);
        if (page >= result.meta.totalPages) break;
      }
      return cameras.filter((camera) => camera.canViewLive);
    },
    // Status badges must not go stale on a monitoring wall, even without realtime events.
    refetchInterval: 60_000,
  });
}
