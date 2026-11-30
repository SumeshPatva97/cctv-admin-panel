import {
  PERMISSION_KEYS,
  type Me,
  type Organization,
  type Permission,
  type Role,
  type RoleGrant,
  type Site,
  type User,
} from '@/types/api';
import { ORG_ID, ROLE_IDS, SITE_IDS, USER_IDS } from '../ids';
import { defineCollection } from '../store';
import { employees } from './workforce';

/* Synthetic identity data: organization, sites, roles, users. No real people. */

const T0 = '2026-01-05T04:30:00.000Z';

/** Password of every seed login (development only; matches the API contract). */
export const SEED_PASSWORD = 'ChangeMe!12345';
/** The only TOTP code the mock accepts. */
export const MOCK_MFA_CODE = '123456';

export type OrganizationRow = Organization;

export const organization = defineCollection<OrganizationRow>('organization', () => [
  {
    id: ORG_ID,
    name: 'Demo Security Services',
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
    settings: {
      enforceMfaForPrivilegedRoles: false,
      defaultLateGraceMinutes: 10,
      auditRetentionDays: 365,
      cameraNoticeText: 'CCTV is in operation on these premises for safety and security.',
    },
  },
]);

export function getOrganization(): OrganizationRow {
  return organization.all()[0]!;
}

export const sites = defineCollection<Site>('sites', () => [
  {
    id: SITE_IDS.headOffice,
    name: 'Head Office',
    address: '12 Example Park, Sector 5',
    timezone: null,
    status: 'ACTIVE',
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: SITE_IDS.warehouse,
    name: 'Warehouse North',
    address: 'Plot 48, Sample Industrial Estate',
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: SITE_IDS.outlet,
    name: 'Retail Outlet East',
    address: null,
    timezone: null,
    status: 'ARCHIVED',
    createdAt: T0,
    updatedAt: '2026-06-18T09:00:00.000Z',
  },
]);

export const PERMISSION_CATALOG: Permission[] = [
  { key: 'dashboard:view', description: 'View the dashboard (sections depend on other permissions)' },
  { key: 'employees:read', description: 'View employees' },
  { key: 'employees:manage', description: 'Create and update employees and shift assignments' },
  { key: 'departments:read', description: 'View departments' },
  { key: 'departments:manage', description: 'Create, update and archive departments' },
  { key: 'shifts:read', description: 'View shifts' },
  { key: 'shifts:manage', description: 'Create, update and archive shifts' },
  { key: 'attendance:self', description: 'Record own attendance and request corrections' },
  { key: 'attendance:read', description: "View other employees' attendance within data scope" },
  { key: 'attendance:manage', description: 'Adjust attendance records within data scope' },
  { key: 'corrections:review', description: 'Approve or reject correction requests within data scope' },
  { key: 'reports:view', description: 'View reports' },
  { key: 'reports:export', description: 'Export reports as CSV' },
  { key: 'cameras:read', description: 'View cameras, metadata and health' },
  { key: 'cameras:view_live', description: 'Watch live camera streams' },
  { key: 'cameras:manage', description: 'Register, update and delete cameras and assignments' },
  { key: 'sites:read', description: 'View sites' },
  { key: 'sites:manage', description: 'Create and update sites' },
  { key: 'users:read', description: 'View users' },
  { key: 'users:manage', description: 'Create and update users and their role grants' },
  { key: 'roles:read', description: 'View roles and permissions' },
  { key: 'roles:manage', description: 'Create, update and delete roles' },
  { key: 'audit:read', description: 'View the audit log' },
  { key: 'settings:read', description: 'View organization settings' },
  { key: 'settings:manage', description: 'Change organization settings' },
];

export type RoleRow = Omit<Role, 'userCount'>;

const ALL = [...PERMISSION_KEYS] as string[];

export const roles = defineCollection<RoleRow>('roles', () => {
  const system = (
    id: string,
    key: string,
    name: string,
    description: string,
    dataScope: Role['dataScope'],
    isPrivileged: boolean,
    permissions: string[],
  ): RoleRow => ({
    id,
    key,
    name,
    description,
    dataScope,
    isSystem: true,
    isPrivileged,
    permissions,
    createdAt: T0,
    updatedAt: T0,
  });

  return [
    system(
      ROLE_IDS.SUPER_ADMIN,
      'SUPER_ADMIN',
      'Super Admin',
      'Full access to every module and setting.',
      'ORGANIZATION',
      true,
      ALL,
    ),
    system(
      ROLE_IDS.ADMIN,
      'ADMIN',
      'Admin',
      'Manages employees, attendance, cameras and users.',
      'ORGANIZATION',
      true,
      ALL.filter((key) => key !== 'roles:manage' && key !== 'settings:manage'),
    ),
    system(
      ROLE_IDS.MANAGER,
      'MANAGER',
      'Manager',
      'Reviews attendance and approvals for their team.',
      'TEAM',
      false,
      [
        'dashboard:view',
        'employees:read',
        'departments:read',
        'shifts:read',
        'attendance:self',
        'attendance:read',
        'corrections:review',
        'reports:view',
        'reports:export',
      ],
    ),
    system(
      ROLE_IDS.SECURITY_OPERATOR,
      'SECURITY_OPERATOR',
      'Security Operator',
      'Monitors assigned cameras and camera health.',
      'ORGANIZATION',
      false,
      ['dashboard:view', 'cameras:read', 'cameras:view_live', 'attendance:self'],
    ),
    system(ROLE_IDS.EMPLOYEE, 'EMPLOYEE', 'Employee', 'Records their own attendance.', 'SELF', false, [
      'attendance:self',
    ]),
    system(
      ROLE_IDS.AUDITOR,
      'AUDITOR',
      'Auditor',
      'Read-only access to records and the audit trail.',
      'ORGANIZATION',
      false,
      [
        'dashboard:view',
        'employees:read',
        'departments:read',
        'shifts:read',
        'attendance:read',
        'reports:view',
        'cameras:read',
        'sites:read',
        'users:read',
        'roles:read',
        'audit:read',
        'settings:read',
      ],
    ),
    {
      id: ROLE_IDS.SITE_SUPERVISOR,
      key: null,
      name: 'Site Supervisor',
      description: 'Custom role: attendance oversight for a single site.',
      dataScope: 'ORGANIZATION',
      isSystem: false,
      isPrivileged: false,
      permissions: ['dashboard:view', 'employees:read', 'attendance:read', 'attendance:self', 'cameras:read'],
      createdAt: '2026-03-02T06:00:00.000Z',
      updatedAt: '2026-03-02T06:00:00.000Z',
    },
  ];
});

export interface UserRow {
  id: string;
  email: string;
  fullName: string;
  /** Mock only. Never serialized. */
  password: string;
  status: User['status'];
  mfaEnabled: boolean;
  /** A setup that has been started but not yet confirmed with a code. */
  pendingMfaSecret: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  grants: RoleGrant[];
  createdAt: string;
  updatedAt: string;
}

export const users = defineCollection<UserRow>('users', () => {
  const user = (
    id: string,
    email: string,
    fullName: string,
    grants: RoleGrant[],
    extra: Partial<UserRow> = {},
  ): UserRow => ({
    id,
    email,
    fullName,
    password: SEED_PASSWORD,
    status: 'ACTIVE',
    mfaEnabled: false,
    pendingMfaSecret: null,
    mustChangePassword: false,
    lastLoginAt: '2026-11-27T03:45:00.000Z',
    grants,
    createdAt: T0,
    updatedAt: T0,
    ...extra,
  });
  const orgWide = (roleId: string): RoleGrant => ({ roleId, siteId: null });

  return [
    user(USER_IDS.superadmin, 'superadmin@demo.local', 'Priya Nair', [orgWide(ROLE_IDS.SUPER_ADMIN)]),
    user(USER_IDS.admin, 'admin@demo.local', 'Arjun Mehta', [orgWide(ROLE_IDS.ADMIN)]),
    user(USER_IDS.manager, 'manager@demo.local', 'Maya Fernandes', [orgWide(ROLE_IDS.MANAGER)]),
    // Site-limited, as in the API seed: the operator's camera scope is Head Office (+ assignments).
    user(USER_IDS.operator, 'operator@demo.local', 'Omar Sheikh', [
      { roleId: ROLE_IDS.SECURITY_OPERATOR, siteId: SITE_IDS.headOffice },
    ]),
    user(USER_IDS.employee, 'employee@demo.local', 'Elena Dsouza', [orgWide(ROLE_IDS.EMPLOYEE)]),
    user(USER_IDS.auditor, 'auditor@demo.local', 'Anil Rao', [orgWide(ROLE_IDS.AUDITOR)]),
    // Mock-only accounts for exercising the remaining auth flows.
    user(USER_IDS.mfa, 'mfa@demo.local', 'Meera Iyer', [orgWide(ROLE_IDS.ADMIN)], { mfaEnabled: true }),
    user(USER_IDS.newhire, 'newhire@demo.local', 'Nikhil Verma', [orgWide(ROLE_IDS.EMPLOYEE)], {
      mustChangePassword: true,
      lastLoginAt: null,
    }),
    user(
      USER_IDS.disabled,
      'disabled@demo.local',
      'Dev Kapoor',
      [{ roleId: ROLE_IDS.SITE_SUPERVISOR, siteId: SITE_IDS.warehouse }],
      { status: 'DISABLED', lastLoginAt: '2026-08-14T10:20:00.000Z' },
    ),
  ];
});

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

export function serializeRole(row: RoleRow): Role {
  const userCount = users.filter((user) => user.grants.some((grant) => grant.roleId === row.id)).length;
  return { ...row, permissions: [...row.permissions], userCount };
}

export function serializeUser(row: UserRow): User {
  const linked = employees.find((employee) => employee.userId === row.id);
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    status: row.status,
    mfaEnabled: row.mfaEnabled,
    mustChangePassword: row.mustChangePassword,
    lastLoginAt: row.lastLoginAt,
    roles: row.grants.flatMap((grant) => {
      const role = roles.get(grant.roleId);
      return role ? [{ id: role.id, key: role.key, name: role.name, siteId: grant.siteId }] : [];
    }),
    employee: linked
      ? {
          id: linked.id,
          employeeCode: linked.employeeCode,
          firstName: linked.firstName,
          lastName: linked.lastName,
        }
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Roles the user holds through any grant. */
export function rolesOf(row: UserRow): RoleRow[] {
  return row.grants.flatMap((grant) => {
    const role = roles.get(grant.roleId);
    return role ? [role] : [];
  });
}

/** Union of permission keys across all of the user's grants. */
export function permissionsOf(row: UserRow): string[] {
  const keys = new Set<string>();
  for (const role of rolesOf(row)) for (const key of role.permissions) keys.add(key);
  return PERMISSION_KEYS.filter((key) => keys.has(key));
}

/** True when the user holds `permission` through a grant that is not restricted to a site. */
export function hasOrgWidePermission(row: UserRow, permission: string): boolean {
  return row.grants.some(
    (grant) => grant.siteId === null && roles.get(grant.roleId)?.permissions.includes(permission),
  );
}

export function buildMe(row: UserRow): Me {
  const org = getOrganization();
  const linked = employees.find((employee) => employee.userId === row.id);
  const privileged = rolesOf(row).some((role) => role.isPrivileged);
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    organization: { id: org.id, name: org.name, timezone: org.timezone },
    roles: row.grants.flatMap((grant) => {
      const role = roles.get(grant.roleId);
      return role
        ? [{ id: role.id, key: role.key, name: role.name, siteId: grant.siteId, dataScope: role.dataScope }]
        : [];
    }),
    permissions: permissionsOf(row),
    employee: linked
      ? {
          id: linked.id,
          employeeCode: linked.employeeCode,
          firstName: linked.firstName,
          lastName: linked.lastName,
          departmentId: linked.departmentId,
          siteId: linked.siteId,
        }
      : null,
    mfaEnabled: row.mfaEnabled,
    mfaEnrollmentRequired: org.settings.enforceMfaForPrivilegedRoles && privileged && !row.mfaEnabled,
    mustChangePassword: row.mustChangePassword,
  };
}

export function activeSuperAdminCount(): number {
  return users.filter(
    (user) => user.status === 'ACTIVE' && user.grants.some((grant) => grant.roleId === ROLE_IDS.SUPER_ADMIN),
  ).length;
}
