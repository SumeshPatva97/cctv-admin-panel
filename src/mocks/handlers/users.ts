import { http } from 'msw';
import type { ApiErrorDetail, RoleGrant } from '@/types/api';
import { recordAudit } from '../db/seeds/audit';
import { ROLE_IDS } from '../db/ids';
import {
  activeSuperAdminCount,
  roles,
  serializeUser,
  sites,
  users,
  type UserRow,
} from '../db/seeds/identity';
import { employees } from '../db/seeds/workforce';
import { newId, nowIso } from '../db/store';
import { Validator, apiUrl, created, errors, matchesText, noContent, ok, paginate, route } from '../http';

function parseGrants(value: unknown, details: ApiErrorDetail[], required: boolean): RoleGrant[] | undefined {
  if (value === undefined) {
    if (required) details.push({ path: 'roles', message: 'At least one role is required' });
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0) {
    details.push({ path: 'roles', message: 'At least one role is required' });
    return undefined;
  }
  const grants: RoleGrant[] = [];
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const grant = entry as Partial<RoleGrant>;
    if (!grant.roleId || !roles.get(grant.roleId)) {
      details.push({ path: `roles.${index}.roleId`, message: 'Unknown role' });
      return;
    }
    const siteId = grant.siteId ?? null;
    if (siteId && !sites.get(siteId)) {
      details.push({ path: `roles.${index}.siteId`, message: 'Unknown site' });
      return;
    }
    const key = `${grant.roleId}|${siteId ?? ''}`;
    if (seen.has(key)) {
      details.push({ path: `roles.${index}.roleId`, message: 'Duplicate role grant' });
      return;
    }
    seen.add(key);
    grants.push({ roleId: grant.roleId, siteId });
  });
  return grants;
}

/** Link (or unlink with `null`) the user's employee record; 409 if it already has another login. */
function linkEmployee(user: UserRow, employeeId: string | null) {
  if (employeeId) {
    const target = employees.get(employeeId);
    if (!target) throw errors.validation([{ path: 'employeeId', message: 'Unknown employee' }]);
    if (target.userId && target.userId !== user.id) {
      throw errors.conflict('This employee is already linked to another login', [
        { path: 'employeeId', message: 'This employee is already linked to another login' },
      ]);
    }
  }
  for (const employee of employees.filter((row) => row.userId === user.id)) {
    if (employee.id !== employeeId) employees.update(employee.id, { userId: null, updatedAt: nowIso() });
  }
  if (employeeId) employees.update(employeeId, { userId: user.id, updatedAt: nowIso() });
}

function findUser(id: string | undefined): UserRow {
  const user = users.get(id);
  if (!user) throw errors.notFound('User');
  return user;
}

export const handlers = [
  http.get(
    apiUrl('/users'),
    route({ anyOf: ['users:read'], orgWide: true }, ({ query }) => {
      const status = query.get('status');
      const roleId = query.get('roleId');
      const rows = users
        .filter(
          (user) =>
            (!status || user.status === status) &&
            (!roleId || user.grants.some((grant) => grant.roleId === roleId)) &&
            matchesText(query.get('q'), user.fullName, user.email),
        )
        .map(serializeUser);
      return paginate(rows, query, {
        sortable: {
          fullName: (user) => user.fullName,
          email: (user) => user.email,
          lastLoginAt: (user) => user.lastLoginAt,
          createdAt: (user) => user.createdAt,
        },
        defaultSort: 'fullName:asc',
      });
    }),
  ),

  http.post(
    apiUrl('/users'),
    route({ anyOf: ['users:manage'], orgWide: true }, ({ body, user: actor, requestId }) => {
      const validator = new Validator(body);
      const email = validator.email('email');
      const fullName = validator.string('fullName', { min: 2, max: 120 });
      const password = validator.string('password', { min: 10, max: 128 });
      const grants = parseGrants(body.roles, validator.details, true);
      validator.assert();
      if (users.find((row) => row.email === email)) {
        throw errors.conflict('A user with this email already exists', [
          { path: 'email', message: 'A user with this email already exists' },
        ]);
      }
      const now = nowIso();
      const row: UserRow = {
        id: newId(),
        email: email!,
        fullName: fullName!,
        password: password!,
        status: 'ACTIVE',
        mfaEnabled: false,
        pendingMfaSecret: null,
        mustChangePassword: true,
        lastLoginAt: null,
        grants: grants!,
        createdAt: now,
        updatedAt: now,
      };
      if (typeof body.employeeId === 'string' && body.employeeId) linkEmployee(row, body.employeeId);
      users.insert(row);
      recordAudit(actor, 'user.created', 'user', row.id, { email: row.email }, requestId);
      return created(serializeUser(row));
    }),
  ),

  http.get(
    apiUrl('/users/:userId'),
    route({ anyOf: ['users:read'], orgWide: true }, ({ params }) =>
      ok(serializeUser(findUser(params.userId))),
    ),
  ),

  http.patch(
    apiUrl('/users/:userId'),
    route({ anyOf: ['users:manage'], orgWide: true }, ({ params, body, user: actor, requestId }) => {
      const target = findUser(params.userId);
      const validator = new Validator(body);
      const fullName =
        body.fullName === undefined ? undefined : validator.string('fullName', { min: 2, max: 120 });
      const status = validator.oneOf('status', ['ACTIVE', 'DISABLED'] as const, { optional: true });
      const grants = parseGrants(body.roles, validator.details, false);
      validator.assert();

      const isSelf = target.id === actor.id;
      if (isSelf && status === 'DISABLED') throw errors.conflict('You cannot disable your own account');

      const wasSuperAdmin =
        target.status === 'ACTIVE' && target.grants.some((grant) => grant.roleId === ROLE_IDS.SUPER_ADMIN);
      const staysSuperAdmin =
        (status ?? target.status) === 'ACTIVE' &&
        (grants ?? target.grants).some((grant) => grant.roleId === ROLE_IDS.SUPER_ADMIN);
      if (wasSuperAdmin && !staysSuperAdmin) {
        if (isSelf) throw errors.conflict('You cannot remove your own Super Admin role');
        if (activeSuperAdminCount() <= 1)
          throw errors.conflict('The organization must keep at least one active Super Admin');
      }

      if (body.employeeId !== undefined) linkEmployee(target, (body.employeeId as string | null) || null);

      users.update(target.id, {
        ...(fullName !== undefined ? { fullName } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(grants !== undefined ? { grants } : {}),
        updatedAt: nowIso(),
      });
      recordAudit(actor, 'user.updated', 'user', target.id, { changed: Object.keys(body) }, requestId);
      return ok(serializeUser(target));
    }),
  ),

  http.post(
    apiUrl('/users/:userId/reset-password'),
    route({ anyOf: ['users:manage'], orgWide: true }, ({ params, body, user: actor, requestId }) => {
      const target = findUser(params.userId);
      const validator = new Validator(body);
      const newPassword = validator.string('newPassword', { min: 10, max: 128 });
      validator.assert();
      users.update(target.id, { password: newPassword!, mustChangePassword: true, updatedAt: nowIso() });
      recordAudit(actor, 'user.password_reset', 'user', target.id, null, requestId);
      return noContent();
    }),
  ),

  http.post(
    apiUrl('/users/:userId/reset-mfa'),
    route({ anyOf: ['users:manage'], orgWide: true }, ({ params, user: actor, requestId }) => {
      const target = findUser(params.userId);
      users.update(target.id, { mfaEnabled: false, pendingMfaSecret: null, updatedAt: nowIso() });
      recordAudit(actor, 'user.mfa_reset', 'user', target.id, null, requestId);
      return noContent();
    }),
  ),

  http.post(
    apiUrl('/users/:userId/revoke-sessions'),
    route({ anyOf: ['users:manage'], orgWide: true }, ({ params, user: actor, requestId }) => {
      const target = findUser(params.userId);
      recordAudit(actor, 'user.sessions_revoked', 'user', target.id, null, requestId);
      return noContent();
    }),
  ),
];
