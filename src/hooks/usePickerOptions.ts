import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SelectOption } from '@/components/ui/Select';
import { api } from '@/services/api';
import { qk, type ResourceKeys } from '@/services/query/queryKeys';
import type { Department, Employee, Role, Shift, Site, User } from '@/types/api';

/**
 * Option lists for pickers (site, department, employee, role, shift, user selects).
 * Each loads the first 100 rows of the list endpoint — enough for the first release; switch
 * a picker to server-side search before an organization outgrows that.
 */
export interface PickerOptions<T> {
  options: SelectOption[];
  items: T[];
  isLoading: boolean;
  error: unknown;
}

const PICKER_PAGE_SIZE = 100;

function usePicker<T>(
  keys: ResourceKeys<string>,
  path: string,
  query: Record<string, string | undefined>,
  toOption: (item: T) => SelectOption,
  enabled: boolean,
): PickerOptions<T> {
  const apiQuery = { ...query, page: 1, pageSize: PICKER_PAGE_SIZE };
  const result = useQuery({
    queryKey: keys.list({ picker: true, ...apiQuery }),
    queryFn: ({ signal }) => api.list<T>(path, { query: apiQuery, signal }),
    staleTime: 60_000,
    enabled,
  });
  const items = result.data?.data;
  const options = useMemo(() => (items ?? []).map(toOption), [items, toOption]);
  return { options, items: items ?? [], isLoading: result.isPending && enabled, error: result.error };
}

interface PickerConfig {
  /** Skip the request (e.g. the user lacks the permission, or the dialog is closed). */
  enabled?: boolean;
}

const siteOption = (site: Site): SelectOption => ({
  value: site.id,
  label: site.status === 'ARCHIVED' ? `${site.name} (archived)` : site.name,
});
export function useSiteOptions({ enabled = true }: PickerConfig = {}) {
  return usePicker<Site>(qk.sites, '/sites', { sort: undefined }, siteOption, enabled);
}

const departmentOption = (department: Department): SelectOption => ({
  value: department.id,
  label: department.status === 'ARCHIVED' ? `${department.name} (archived)` : department.name,
});
export function useDepartmentOptions({ enabled = true }: PickerConfig = {}) {
  return usePicker<Department>(qk.departments, '/departments', {}, departmentOption, enabled);
}

export function employeeLabel(employee: Pick<Employee, 'firstName' | 'lastName' | 'employeeCode'>): string {
  return `${employee.firstName} ${employee.lastName} (${employee.employeeCode})`;
}
const employeeOption = (employee: Employee): SelectOption => ({
  value: employee.id,
  label: employeeLabel(employee),
});
export function useEmployeeOptions({
  enabled = true,
  status,
}: PickerConfig & { status?: Employee['status'] } = {}) {
  return usePicker<Employee>(
    qk.employees,
    '/employees',
    { status, sort: 'lastName:asc' },
    employeeOption,
    enabled,
  );
}

const roleOption = (role: Role): SelectOption => ({ value: role.id, label: role.name });
export function useRoleOptions({ enabled = true }: PickerConfig = {}) {
  return usePicker<Role>(qk.roles, '/roles', {}, roleOption, enabled);
}

const shiftOption = (shift: Shift): SelectOption => ({
  value: shift.id,
  label: `${shift.name} (${shift.startLocalTime}–${shift.endLocalTime})`,
});
export function useShiftOptions({ enabled = true }: PickerConfig = {}) {
  return usePicker<Shift>(qk.shifts, '/shifts', { status: 'ACTIVE' }, shiftOption, enabled);
}

const userOption = (user: User): SelectOption => ({
  value: user.id,
  label: `${user.fullName} (${user.email})`,
});
export function useUserOptions({ enabled = true }: PickerConfig = {}) {
  return usePicker<User>(qk.users, '/users', {}, userOption, enabled);
}
