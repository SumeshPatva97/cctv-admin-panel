import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type {
  CreateEmployeeRequest,
  CreateShiftAssignmentRequest,
  Employee,
  ShiftAssignment,
  UpdateEmployeeRequest,
} from '@/types/api';

export function useEmployee(employeeId: string | undefined) {
  return useQuery({
    queryKey: qk.employees.detail(employeeId ?? ''),
    queryFn: ({ signal }) => api.get<Employee>(`/employees/${employeeId}`, { signal }),
    enabled: Boolean(employeeId),
  });
}

export function useShiftAssignments(employeeId: string | undefined) {
  return useQuery({
    queryKey: qk.employees.sub(employeeId ?? '', 'shift-assignments'),
    queryFn: ({ signal }) =>
      api.get<ShiftAssignment[]>(`/employees/${employeeId}/shift-assignments`, { signal }),
    enabled: Boolean(employeeId),
  });
}

export const employeesApi = {
  create: (body: CreateEmployeeRequest) => api.post<Employee>('/employees', body),
  update: (employeeId: string, body: UpdateEmployeeRequest) =>
    api.patch<Employee>(`/employees/${employeeId}`, body),
  assignShift: (employeeId: string, body: CreateShiftAssignmentRequest) =>
    api.post<ShiftAssignment>(`/employees/${employeeId}/shift-assignments`, body),
  removeShiftAssignment: (employeeId: string, assignmentId: string) =>
    api.delete(`/employees/${employeeId}/shift-assignments/${assignmentId}`),
};
