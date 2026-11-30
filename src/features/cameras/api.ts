import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type {
  Camera,
  CameraAssignment,
  CameraHealth,
  ConnectionTestResult,
  CreateCameraRequest,
  Organization,
  UpdateCameraAssignmentsRequest,
  UpdateCameraRequest,
} from '@/types/api';

/** The API allows up to ~15 s for a connection test; the client waits 20 s (contract §8). */
export const TEST_CONNECTION_TIMEOUT_MS = 20_000;

export function useCamera(cameraId: string | undefined) {
  return useQuery({
    queryKey: qk.cameras.detail(cameraId ?? ''),
    queryFn: ({ signal }) => api.get<Camera>(`/cameras/${cameraId}`, { signal }),
    enabled: Boolean(cameraId),
  });
}

export function useCameraHealth(cameraId: string | undefined) {
  return useQuery({
    queryKey: qk.cameras.sub(cameraId ?? '', 'health'),
    queryFn: ({ signal }) => api.get<CameraHealth>(`/cameras/${cameraId}/health`, { signal }),
    enabled: Boolean(cameraId),
  });
}

export function useCameraAssignments(cameraId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: qk.cameras.sub(cameraId ?? '', 'assignments'),
    queryFn: ({ signal }) => api.get<CameraAssignment[]>(`/cameras/${cameraId}/assignments`, { signal }),
    enabled: Boolean(cameraId) && enabled,
  });
}

/**
 * The organization's camera notice. `GET /organization` needs `settings:read`; without it the
 * caller passes `enabled: false` and the built-in notice is shown instead.
 */
export function useCameraNoticeText(enabled: boolean) {
  return useQuery({
    queryKey: qk.organization.detail('current'),
    queryFn: ({ signal }) => api.get<Organization>('/organization', { signal }),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    select: (organization) => organization.settings.cameraNoticeText.trim(),
  });
}

export const camerasApi = {
  create: (body: CreateCameraRequest) => api.post<Camera>('/cameras', body),
  update: (cameraId: string, body: UpdateCameraRequest) => api.patch<Camera>(`/cameras/${cameraId}`, body),
  remove: (cameraId: string) => api.delete(`/cameras/${cameraId}`),
  /** Rejects with an `AbortError` when the 20 s client timeout passes. */
  testConnection: (cameraId: string, signal?: AbortSignal) =>
    api.post<ConnectionTestResult>(`/cameras/${cameraId}/test-connection`, undefined, { signal }),
  setAssignments: (cameraId: string, body: UpdateCameraAssignmentsRequest) =>
    api.put<CameraAssignment[]>(`/cameras/${cameraId}/assignments`, body),
};
