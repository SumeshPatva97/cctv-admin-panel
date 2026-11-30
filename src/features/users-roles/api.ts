import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type {
  CreateRoleRequest,
  CreateUserRequest,
  Permission,
  Role,
  UpdateRoleRequest,
  UpdateUserRequest,
  User,
} from '@/types/api';

export const usersApi = {
  create: (body: CreateUserRequest) => api.post<User>('/users', body),
  update: (userId: string, body: UpdateUserRequest) => api.patch<User>(`/users/${userId}`, body),
  resetPassword: (userId: string, newPassword: string) =>
    api.post(`/users/${userId}/reset-password`, { newPassword }),
  resetMfa: (userId: string) => api.post(`/users/${userId}/reset-mfa`),
  revokeSessions: (userId: string) => api.post(`/users/${userId}/revoke-sessions`),
};

export const rolesApi = {
  create: (body: CreateRoleRequest) => api.post<Role>('/roles', body),
  update: (roleId: string, body: UpdateRoleRequest) => api.patch<Role>(`/roles/${roleId}`, body),
  remove: (roleId: string) => api.delete(`/roles/${roleId}`),
};

export function useRole(roleId: string | undefined) {
  return useQuery({
    queryKey: qk.roles.detail(roleId ?? ''),
    queryFn: ({ signal }) => api.get<Role>(`/roles/${roleId}`, { signal }),
    enabled: Boolean(roleId),
  });
}

/** `GET /permissions` — the permission catalog (unpaginated). */
export function usePermissionCatalog() {
  return useQuery({
    queryKey: qk.permissions.list(),
    queryFn: ({ signal }) => api.get<Permission[]>('/permissions', { signal }),
    staleTime: 10 * 60_000,
  });
}
