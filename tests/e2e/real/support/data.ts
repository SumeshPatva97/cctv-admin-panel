import { ApiSession } from './api';
import { RUN_ID, SEED_PASSWORD } from './env';

/* Minimal shapes of what the tests read back (the full types live in src/types/api.ts). */
export interface EmployeeRecord {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  departmentId: string | null;
  managerId: string | null;
  siteId: string | null;
  userId: string | null;
}
export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
}
export interface RoleRecord {
  id: string;
  key: string | null;
  name: string;
  permissions: string[];
}
export interface MeRecord {
  id: string;
  email: string;
  fullName: string;
  permissions: string[];
  organization: { id: string; name: string; timezone: string };
  employee: { id: string; employeeCode: string; firstName: string; lastName: string } | null;
}
export interface Login {
  email: string;
  password: string;
  userId: string;
  fullName: string;
}
export interface EmployeeLogin extends Login {
  employee: EmployeeRecord;
}

let counter = 0;
const next = () => `${RUN_ID}${String(++counter).padStart(3, '0')}`;

/** Passwords the tests set themselves (policy: 10–128 characters). */
export const NEW_PASSWORD = 'E2e-Changed!2468';
const TEMPORARY_PASSWORD = 'E2e-Temporary!1357';

export async function systemRole(api: ApiSession, key: string): Promise<RoleRecord> {
  const roles = await api.list<RoleRecord>('/roles', { pageSize: 100 });
  const role = roles.data.find((candidate) => candidate.key === key);
  if (!role) throw new Error(`System role ${key} is missing from the seed`);
  return role;
}

export async function createEmployee(
  api: ApiSession,
  fields: Partial<{
    firstName: string;
    lastName: string;
    departmentId: string | null;
    managerId: string | null;
    siteId: string | null;
    jobTitle: string;
  }> = {},
): Promise<EmployeeRecord> {
  const id = next();
  return api.post<EmployeeRecord>('/employees', {
    employeeCode: `E2E-${id}`,
    firstName: 'Testa',
    lastName: `Person${id}`,
    ...fields,
  });
}

/**
 * A user the way an administrator would create one: a temporary password that must be changed
 * at first sign-in. `activated: true` (default) performs that first sign-in and password change,
 * so the returned login can be used straight away.
 */
export async function createLogin(
  api: ApiSession,
  options: {
    roleKey?: string;
    roleId?: string;
    siteId?: string | null;
    employeeId?: string;
    fullName?: string;
    activated?: boolean;
  } = {},
): Promise<Login> {
  const id = next();
  const roleId = options.roleId ?? (await systemRole(api, options.roleKey ?? 'EMPLOYEE')).id;
  const email = `e2e.${id.toLowerCase()}@example.test`;
  const fullName = options.fullName ?? `E2E User ${id}`;
  const user = await api.post<UserRecord>('/users', {
    email,
    fullName,
    password: TEMPORARY_PASSWORD,
    roles: [{ roleId, siteId: options.siteId ?? null }],
    ...(options.employeeId ? { employeeId: options.employeeId } : {}),
  });
  if (options.activated === false) {
    return { email, password: TEMPORARY_PASSWORD, userId: user.id, fullName };
  }
  const first = await ApiSession.login(email, TEMPORARY_PASSWORD);
  await first.post('/auth/change-password', { currentPassword: TEMPORARY_PASSWORD, newPassword: NEW_PASSWORD });
  await first.dispose();
  return { email, password: NEW_PASSWORD, userId: user.id, fullName };
}

/** A fresh employee record with its own EMPLOYEE login (nothing recorded yet, no shift). */
export async function createEmployeeLogin(
  api: ApiSession,
  fields: Parameters<typeof createEmployee>[1] & { roleKey?: string } = {},
): Promise<EmployeeLogin> {
  const { roleKey, ...employeeFields } = fields;
  const employee = await createEmployee(api, employeeFields);
  const login = await createLogin(api, {
    roleKey: roleKey ?? 'EMPLOYEE',
    employeeId: employee.id,
    fullName: `${employee.firstName} ${employee.lastName}`,
  });
  return { ...login, employee };
}

export async function me(api: ApiSession): Promise<MeRecord> {
  return api.get<MeRecord>('/auth/me');
}

/** `2026-12-22` in an IANA timezone. */
export function localDate(timezone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** `09:30` in an IANA timezone (24 h). */
export function localTime(timezone: string, at: Date | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(at));
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export { SEED_PASSWORD };
