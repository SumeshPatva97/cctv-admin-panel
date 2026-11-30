import { seedId } from './store';

/** Stable ids of seed rows, shared by seed modules, handlers and tests. */
export const ORG_ID = seedId(0x1, 1);

export const SITE_IDS = {
  headOffice: seedId(0x2, 1),
  warehouse: seedId(0x2, 2),
  outlet: seedId(0x2, 3),
} as const;

export const ROLE_IDS = {
  SUPER_ADMIN: seedId(0x3, 1),
  ADMIN: seedId(0x3, 2),
  MANAGER: seedId(0x3, 3),
  SECURITY_OPERATOR: seedId(0x3, 4),
  EMPLOYEE: seedId(0x3, 5),
  AUDITOR: seedId(0x3, 6),
  SITE_SUPERVISOR: seedId(0x3, 7),
} as const;

export const USER_IDS = {
  superadmin: seedId(0x4, 1),
  admin: seedId(0x4, 2),
  manager: seedId(0x4, 3),
  operator: seedId(0x4, 4),
  employee: seedId(0x4, 5),
  auditor: seedId(0x4, 6),
  mfa: seedId(0x4, 7),
  newhire: seedId(0x4, 8),
  disabled: seedId(0x4, 9),
} as const;

export const DEPARTMENT_IDS = {
  operations: seedId(0x5, 1),
  security: seedId(0x5, 2),
  hr: seedId(0x5, 3),
  facilities: seedId(0x5, 4),
  it: seedId(0x5, 5),
  legacy: seedId(0x5, 6),
} as const;

export const SHIFT_IDS = {
  day: seedId(0x6, 1),
  night: seedId(0x6, 2),
  weekend: seedId(0x6, 3),
} as const;

/** `employeeId(1)` is the employee with code `EMP-0001`. */
export const employeeId = (n: number) => seedId(0x7, n);
