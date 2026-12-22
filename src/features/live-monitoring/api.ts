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
 * Every camera the user can see, optionally for one site; the monitoring wall shows those with
 * `canViewLive` (see `selectWallCameras`).
 *
 * The list endpoint has no "viewable" filter and its scope is `cameras:read`, which can be
 * wider than `cameras:view_live`, so the cameras are loaded in full (up to 1 000) and paged
 * by the page — the grid's page size is 1, 4 or 9 tiles, not an API page.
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
      return cameras;
    },
    // Status badges must not go stale on a monitoring wall, even without realtime events.
    refetchInterval: 60_000,
  });
}

/**
 * The cameras of the monitoring wall: those the user may watch (`canViewLive`), plus any that
 * was on the wall earlier in this visit (`watched`) and has been disabled since.
 *
 * The API reports `canViewLive: false` for a disabled camera, so without the second rule a
 * camera an administrator disables would vanish from under the viewer the moment the list
 * refreshes — with no explanation. It stays as a "Camera disabled" tile instead, and plays
 * again by itself when it is enabled. A camera that leaves the list (deleted, access removed)
 * does go: there is nothing left to show for it.
 */
export function selectWallCameras(listed: readonly Camera[], watched: ReadonlySet<string>): Camera[] {
  return listed.filter(
    (camera) => camera.canViewLive || (camera.status === 'DISABLED' && watched.has(camera.id)),
  );
}
