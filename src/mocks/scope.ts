import { roles, type UserRow } from './db/seeds/identity';
import { departments, employees, type EmployeeRow } from './db/seeds/workforce';

/**
 * Contract §3 data scope for workforce records. Returns a predicate telling whether the
 * caller may see an employee for `permission` (union over all grants whose role has it).
 * Reuse this in attendance/report mocks so scoping stays consistent.
 */
export function employeeScope(user: UserRow, permission: string): (employee: EmployeeRow) => boolean {
  const own = employees.find((employee) => employee.userId === user.id);
  const managedDepartments = own
    ? new Set(
        departments
          .filter((department) => department.managerEmployeeId === own.id)
          .map((department) => department.id),
      )
    : new Set<string>();

  const checks: ((employee: EmployeeRow) => boolean)[] = [];
  for (const grant of user.grants) {
    const role = roles.get(grant.roleId);
    if (!role?.permissions.includes(permission)) continue;
    const inSite = (employee: EmployeeRow) => grant.siteId === null || employee.siteId === grant.siteId;
    if (role.dataScope === 'ORGANIZATION') {
      checks.push(inSite);
    } else if (role.dataScope === 'TEAM') {
      checks.push(
        (employee) =>
          own !== undefined &&
          inSite(employee) &&
          (employee.id === own.id ||
            employee.managerId === own.id ||
            (employee.departmentId !== null && managedDepartments.has(employee.departmentId))),
      );
    } else {
      checks.push((employee) => own !== undefined && employee.id === own.id);
    }
  }
  return (employee) => checks.some((check) => check(employee));
}
