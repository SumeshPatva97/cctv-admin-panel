import { http } from 'msw';
import { PERMISSION_KEYS, type ApiErrorDetail } from '@/types/api';
import { recordAudit } from '../db/seeds/audit';
import { PERMISSION_CATALOG, roles, serializeRole, users, type RoleRow } from '../db/seeds/identity';
import { newId, nowIso } from '../db/store';
import { Validator, apiUrl, created, errors, matchesText, noContent, ok, paginate, route } from '../http';

function parsePermissions(
  value: unknown,
  details: ApiErrorDetail[],
  required: boolean,
): string[] | undefined {
  if (value === undefined) {
    if (required) details.push({ path: 'permissions', message: 'Required' });
    return undefined;
  }
  if (!Array.isArray(value)) {
    details.push({ path: 'permissions', message: 'Must be a list of permission keys' });
    return undefined;
  }
  const unknown = value.filter((key) => !(PERMISSION_KEYS as readonly string[]).includes(String(key)));
  if (unknown.length > 0) {
    details.push({ path: 'permissions', message: `Unknown permission: ${unknown.join(', ')}` });
    return undefined;
  }
  return PERMISSION_KEYS.filter((key) => value.includes(key));
}

function findRole(id: string | undefined): RoleRow {
  const role = roles.get(id);
  if (!role) throw errors.notFound('Role');
  return role;
}

function assertUniqueName(name: string, exceptId?: string) {
  if (roles.find((role) => role.id !== exceptId && role.name.toLowerCase() === name.toLowerCase())) {
    throw errors.conflict('A role with this name already exists', [
      { path: 'name', message: 'A role with this name already exists' },
    ]);
  }
}

export const handlers = [
  http.get(
    apiUrl('/roles'),
    // Also allowed with users:read so the user form can list roles.
    route({ anyOf: ['roles:read', 'users:read'], orgWide: true }, ({ query }) => {
      const rows = roles
        .filter((role) => matchesText(query.get('q'), role.name, role.description))
        .map(serializeRole);
      return paginate(rows, query, {
        sortable: { name: (role) => role.name, createdAt: (role) => role.createdAt },
      });
    }),
  ),

  http.post(
    apiUrl('/roles'),
    route({ anyOf: ['roles:manage'], orgWide: true }, ({ body, user, requestId }) => {
      const validator = new Validator(body);
      const name = validator.string('name', { min: 2, max: 80 });
      const description = validator.nullableString('description', { max: 300 });
      const dataScope = validator.oneOf('dataScope', ['ORGANIZATION', 'TEAM', 'SELF'] as const);
      const permissions = parsePermissions(body.permissions, validator.details, true);
      validator.assert();
      assertUniqueName(name!);
      const now = nowIso();
      const role: RoleRow = {
        id: newId(),
        key: null,
        name: name!,
        description: description ?? null,
        dataScope: dataScope!,
        isSystem: false,
        isPrivileged: body.isPrivileged === true,
        permissions: permissions!,
        createdAt: now,
        updatedAt: now,
      };
      roles.insert(role);
      recordAudit(
        user,
        'role.created',
        'role',
        role.id,
        { name: role.name, permissions: role.permissions.length },
        requestId,
      );
      return created(serializeRole(role));
    }),
  ),

  http.get(
    apiUrl('/roles/:roleId'),
    route({ anyOf: ['roles:read'], orgWide: true }, ({ params }) =>
      ok(serializeRole(findRole(params.roleId))),
    ),
  ),

  http.patch(
    apiUrl('/roles/:roleId'),
    route({ anyOf: ['roles:manage'], orgWide: true }, ({ params, body, user, requestId }) => {
      const role = findRole(params.roleId);
      if (role.isSystem) throw errors.conflict('System roles cannot be changed');
      const validator = new Validator(body);
      const name = body.name === undefined ? undefined : validator.string('name', { min: 2, max: 80 });
      const description = validator.nullableString('description', { max: 300 });
      const dataScope = validator.oneOf('dataScope', ['ORGANIZATION', 'TEAM', 'SELF'] as const, {
        optional: true,
      });
      const permissions = parsePermissions(body.permissions, validator.details, false);
      validator.assert();
      if (name) assertUniqueName(name, role.id);
      roles.update(role.id, {
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(dataScope !== undefined ? { dataScope } : {}),
        ...(typeof body.isPrivileged === 'boolean' ? { isPrivileged: body.isPrivileged } : {}),
        ...(permissions !== undefined ? { permissions } : {}),
        updatedAt: nowIso(),
      });
      recordAudit(user, 'role.updated', 'role', role.id, { changed: Object.keys(body) }, requestId);
      return ok(serializeRole(role));
    }),
  ),

  http.delete(
    apiUrl('/roles/:roleId'),
    route({ anyOf: ['roles:manage'], orgWide: true }, ({ params, user, requestId }) => {
      const role = findRole(params.roleId);
      if (role.isSystem) throw errors.conflict('System roles cannot be deleted');
      const assigned = users.filter((row) => row.grants.some((grant) => grant.roleId === role.id)).length;
      if (assigned > 0) {
        throw errors.conflict(
          `This role is assigned to ${assigned} user${assigned === 1 ? '' : 's'}. Remove it from them before deleting it.`,
        );
      }
      roles.remove(role.id);
      recordAudit(user, 'role.deleted', 'role', role.id, { name: role.name }, requestId);
      return noContent();
    }),
  ),

  http.get(
    apiUrl('/permissions'),
    route({ anyOf: ['roles:read'], orgWide: true }, () => ok(PERMISSION_CATALOG)),
  ),
];
