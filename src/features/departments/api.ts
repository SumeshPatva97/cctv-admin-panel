import { api } from '@/services/api';
import type { CreateDepartmentRequest, Department, UpdateDepartmentRequest } from '@/types/api';

export const departmentsApi = {
  create: (body: CreateDepartmentRequest) => api.post<Department>('/departments', body),
  update: (departmentId: string, body: UpdateDepartmentRequest) =>
    api.patch<Department>(`/departments/${departmentId}`, body),
  /** `DELETE` archives the department (409 while it still has active employees). */
  archive: (departmentId: string) => api.delete(`/departments/${departmentId}`),
};
