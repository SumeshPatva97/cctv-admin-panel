import { http } from 'msw';
import { recordAudit } from '../db/seeds/audit';
import { sites } from '../db/seeds/identity';
import { departments, employees, serializeDepartment, type DepartmentRow } from '../db/seeds/workforce';
import { newId, nowIso } from '../db/store';
import { Validator, apiUrl, created, errors, matchesText, noContent, ok, paginate, route } from '../http';

function findDepartment(id: string | undefined): DepartmentRow {
  const department = departments.get(id);
  if (!department) throw errors.notFound('Department');
  return department;
}

function validate(body: Record<string, unknown>, existing: DepartmentRow | null) {
  const validator = new Validator(body);
  const name =
    existing === null || body.name !== undefined ? validator.string('name', { min: 2, max: 120 }) : undefined;
  const description = validator.nullableString('description', { max: 500 });
  const siteId = validator.nullableString('siteId');
  const managerEmployeeId = validator.nullableString('managerEmployeeId');
  if (siteId && !sites.get(siteId)) validator.fail('siteId', 'Unknown site');
  if (managerEmployeeId && !employees.get(managerEmployeeId))
    validator.fail('managerEmployeeId', 'Unknown employee');
  // PATCH only: `status: "ACTIVE"` restores an archived department (§9a).
  const status =
    existing === null ? undefined : validator.oneOf('status', ['ACTIVE', 'ARCHIVED'] as const, { optional: true });
  validator.assert();
  if (
    name &&
    departments.find((row) => row.id !== existing?.id && row.name.toLowerCase() === name.toLowerCase())
  ) {
    throw errors.conflict('A department with this name already exists', [
      { path: 'name', message: 'A department with this name already exists' },
    ]);
  }
  return { name, description, siteId, managerEmployeeId, status };
}

export const handlers = [
  http.get(
    apiUrl('/departments'),
    // Also readable as reference data with employees:read (§9a).
    route({ anyOf: ['departments:read', 'employees:read'] }, ({ query }) => {
      const status = query.get('status');
      const siteId = query.get('siteId');
      const rows = departments
        .filter(
          (department) =>
            (!status || department.status === status) &&
            (!siteId || department.siteId === siteId) &&
            matchesText(query.get('q'), department.name, department.description),
        )
        .map(serializeDepartment);
      return paginate(rows, query, {
        sortable: { name: (department) => department.name, createdAt: (department) => department.createdAt },
        defaultSort: 'name:asc',
      });
    }),
  ),

  http.post(
    apiUrl('/departments'),
    route({ anyOf: ['departments:manage'], orgWide: true }, ({ body, user, requestId }) => {
      const fields = validate(body, null);
      const now = nowIso();
      const row: DepartmentRow = {
        id: newId(),
        name: fields.name!,
        description: fields.description ?? null,
        siteId: fields.siteId ?? null,
        managerEmployeeId: fields.managerEmployeeId ?? null,
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      };
      departments.insert(row);
      recordAudit(user, 'department.created', 'department', row.id, { name: row.name }, requestId);
      return created(serializeDepartment(row));
    }),
  ),

  http.get(
    apiUrl('/departments/:departmentId'),
    route({ anyOf: ['departments:read', 'employees:read'] }, ({ params }) =>
      ok(serializeDepartment(findDepartment(params.departmentId))),
    ),
  ),

  http.patch(
    apiUrl('/departments/:departmentId'),
    route({ anyOf: ['departments:manage'], orgWide: true }, ({ params, body, user, requestId }) => {
      const department = findDepartment(params.departmentId);
      const fields = validate(body, department);
      departments.update(department.id, {
        ...(fields.name !== undefined ? { name: fields.name } : {}),
        ...(fields.description !== undefined ? { description: fields.description } : {}),
        ...(fields.siteId !== undefined ? { siteId: fields.siteId } : {}),
        ...(fields.managerEmployeeId !== undefined ? { managerEmployeeId: fields.managerEmployeeId } : {}),
        // `status: "ACTIVE"` restores an archived department (§9a).
        ...(fields.status !== undefined ? { status: fields.status } : {}),
        updatedAt: nowIso(),
      });
      recordAudit(
        user,
        'department.updated',
        'department',
        department.id,
        { changed: Object.keys(body) },
        requestId,
      );
      return ok(serializeDepartment(department));
    }),
  ),

  // DELETE archives; refused while active employees remain.
  http.delete(
    apiUrl('/departments/:departmentId'),
    route({ anyOf: ['departments:manage'], orgWide: true }, ({ params, user, requestId }) => {
      const department = findDepartment(params.departmentId);
      const active = employees.filter(
        (employee) => employee.departmentId === department.id && employee.status === 'ACTIVE',
      ).length;
      if (active > 0) {
        throw errors.conflict(
          `This department still has ${active} active employee${active === 1 ? '' : 's'}. Move or deactivate them before archiving.`,
        );
      }
      departments.update(department.id, { status: 'ARCHIVED', updatedAt: nowIso() });
      recordAudit(user, 'department.archived', 'department', department.id, null, requestId);
      return noContent();
    }),
  ),
];
