import { http } from 'msw';
import { addCalendarDays } from '@/lib/datetime';
import { recordAudit } from '../db/seeds/audit';
import { sites, users } from '../db/seeds/identity';
import {
  departments,
  employees,
  mockToday,
  serializeAssignment,
  serializeEmployee,
  shiftAssignments,
  shifts,
  type EmployeeRow,
  type ShiftAssignmentRow,
} from '../db/seeds/workforce';
import { newId, nowIso } from '../db/store';
import {
  Validator,
  apiUrl,
  created,
  errors,
  matchesText,
  noContent,
  ok,
  paginate,
  route,
  type RouteContext,
} from '../http';
import { employeeScope } from '../scope';

const STATUSES = ['ACTIVE', 'INACTIVE', 'TERMINATED'] as const;

/** 404 for missing *and* out-of-scope employees (never reveal existence). */
function findInScope(context: RouteContext, permission: string): EmployeeRow {
  const employee = employees.get(context.params.employeeId);
  if (!employee || !employeeScope(context.user, permission)(employee)) throw errors.notFound('Employee');
  return employee;
}

interface EmployeeFields {
  employeeCode?: string;
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  departmentId?: string | null;
  managerId?: string | null;
  siteId?: string | null;
  hireDate?: string | null;
  terminationDate?: string | null;
  status?: (typeof STATUSES)[number];
  userId?: string | null;
}

function validateEmployee(body: Record<string, unknown>, existing: EmployeeRow | null): EmployeeFields {
  const validator = new Validator(body);
  const creating = existing === null;
  const required = (path: string, max: number) =>
    creating || body[path] !== undefined ? validator.string(path, { max }) : undefined;

  const fields: EmployeeFields = {
    employeeCode: required('employeeCode', 32),
    firstName: required('firstName', 80),
    lastName: required('lastName', 80),
    email: validator.email('email', { optional: true }),
    phone: validator.nullableString('phone', { max: 32 }),
    jobTitle: validator.nullableString('jobTitle', { max: 120 }),
    departmentId: validator.nullableString('departmentId'),
    managerId: validator.nullableString('managerId'),
    siteId: validator.nullableString('siteId'),
    hireDate: validator.date('hireDate'),
    terminationDate: creating ? undefined : validator.date('terminationDate'),
    status: validator.oneOf('status', STATUSES, { optional: true }),
    userId: creating ? undefined : validator.nullableString('userId'),
  };

  if (fields.employeeCode && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fields.employeeCode)) {
    validator.fail('employeeCode', 'Use letters, numbers, dots, dashes or underscores');
  }
  if (fields.departmentId && !departments.get(fields.departmentId))
    validator.fail('departmentId', 'Unknown department');
  if (fields.siteId && !sites.get(fields.siteId)) validator.fail('siteId', 'Unknown site');
  if (fields.managerId) {
    if (!employees.get(fields.managerId)) validator.fail('managerId', 'Unknown employee');
    else if (existing && fields.managerId === existing.id)
      validator.fail('managerId', 'An employee cannot be their own manager');
  }
  if (fields.userId && !users.get(fields.userId)) validator.fail('userId', 'Unknown user');
  const hire = fields.hireDate ?? existing?.hireDate;
  if (fields.terminationDate && hire && fields.terminationDate < hire) {
    validator.fail('terminationDate', 'Termination date cannot be before the hire date');
  }
  validator.assert();

  if (fields.employeeCode) {
    const code = fields.employeeCode.toLowerCase();
    if (employees.find((row) => row.id !== existing?.id && row.employeeCode.toLowerCase() === code)) {
      throw errors.conflict('An employee with this code already exists', [
        { path: 'employeeCode', message: 'An employee with this code already exists' },
      ]);
    }
  }
  if (fields.email) {
    if (employees.find((row) => row.id !== existing?.id && row.email === fields.email)) {
      throw errors.conflict('An employee with this email already exists', [
        { path: 'email', message: 'An employee with this email already exists' },
      ]);
    }
  }
  if (fields.userId) {
    if (employees.find((row) => row.id !== existing?.id && row.userId === fields.userId)) {
      throw errors.conflict('This login is already linked to another employee', [
        { path: 'userId', message: 'This login is already linked to another employee' },
      ]);
    }
  }
  return fields;
}

function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>;
}

export const handlers = [
  http.get(
    apiUrl('/employees'),
    route({ anyOf: ['employees:read'] }, ({ query, user }) => {
      const inScope = employeeScope(user, 'employees:read');
      const status = query.get('status');
      const departmentId = query.get('departmentId');
      const siteId = query.get('siteId');
      const managerId = query.get('managerId');
      const rows = employees
        .filter(
          (employee) =>
            inScope(employee) &&
            (!status || employee.status === status) &&
            (!departmentId || employee.departmentId === departmentId) &&
            (!siteId || employee.siteId === siteId) &&
            (!managerId || employee.managerId === managerId) &&
            matchesText(
              query.get('q'),
              `${employee.firstName} ${employee.lastName}`,
              employee.employeeCode,
              employee.email,
            ),
        )
        .map(serializeEmployee);
      return paginate(rows, query, {
        sortable: {
          employeeCode: (employee) => employee.employeeCode,
          lastName: (employee) => `${employee.lastName} ${employee.firstName}`,
          createdAt: (employee) => employee.createdAt,
        },
        defaultSort: 'employeeCode:asc',
      });
    }),
  ),

  http.post(
    apiUrl('/employees'),
    route({ anyOf: ['employees:manage'] }, ({ body, user, requestId }) => {
      const fields = validateEmployee(body, null);
      const now = nowIso();
      const row: EmployeeRow = {
        id: newId(),
        employeeCode: fields.employeeCode!,
        firstName: fields.firstName!,
        lastName: fields.lastName!,
        email: fields.email ?? null,
        phone: fields.phone ?? null,
        jobTitle: fields.jobTitle ?? null,
        status: fields.status ?? 'ACTIVE',
        hireDate: fields.hireDate ?? null,
        terminationDate: null,
        departmentId: fields.departmentId ?? null,
        managerId: fields.managerId ?? null,
        siteId: fields.siteId ?? null,
        userId: null,
        createdAt: now,
        updatedAt: now,
      };
      employees.insert(row);
      recordAudit(
        user,
        'employee.created',
        'employee',
        row.id,
        { employeeCode: row.employeeCode },
        requestId,
      );
      return created(serializeEmployee(row));
    }),
  ),

  // Must be registered before `/employees/:employeeId`.
  http.get(
    apiUrl('/employees/me'),
    route({}, ({ user }) => {
      const own = employees.find((employee) => employee.userId === user.id);
      if (!own) throw errors.notFound('Employee');
      return ok(serializeEmployee(own));
    }),
  ),

  http.get(
    apiUrl('/employees/:employeeId'),
    route({ anyOf: ['employees:read'] }, (context) =>
      ok(serializeEmployee(findInScope(context, 'employees:read'))),
    ),
  ),

  http.patch(
    apiUrl('/employees/:employeeId'),
    route({ anyOf: ['employees:manage'] }, (context) => {
      const employee = findInScope(context, 'employees:manage');
      const fields = validateEmployee(context.body, employee);
      employees.update(employee.id, { ...defined(fields), updatedAt: nowIso() });
      recordAudit(
        context.user,
        'employee.updated',
        'employee',
        employee.id,
        { changed: Object.keys(context.body) },
        context.requestId,
      );
      return ok(serializeEmployee(employee));
    }),
  ),

  http.get(
    apiUrl('/employees/:employeeId/shift-assignments'),
    route({}, (context) => {
      const employee = employees.get(context.params.employeeId);
      const isOwn = employee?.userId === context.user.id;
      const canRead =
        employee !== undefined &&
        context.permissions.includes('employees:read') &&
        employeeScope(context.user, 'employees:read')(employee);
      if (!employee || (!isOwn && !canRead)) throw errors.notFound('Employee');
      const rows = shiftAssignments
        .filter((assignment) => assignment.employeeId === employee.id)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
        .map(serializeAssignment);
      return ok(rows);
    }),
  ),

  http.post(
    apiUrl('/employees/:employeeId/shift-assignments'),
    route({ anyOf: ['employees:manage'] }, (context) => {
      const employee = findInScope(context, 'employees:manage');
      const validator = new Validator(context.body);
      const shiftId = validator.string('shiftId');
      const effectiveFrom = validator.date('effectiveFrom');
      const effectiveTo = validator.date('effectiveTo');
      if (!effectiveFrom) validator.fail('effectiveFrom', 'Required');
      const shift = shifts.get(shiftId);
      if (shiftId && !shift) validator.fail('shiftId', 'Unknown shift');
      if (shift && shift.status !== 'ACTIVE') validator.fail('shiftId', 'This shift is archived');
      if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
        validator.fail('effectiveTo', 'End date cannot be before the start date');
      }
      validator.assert();

      const from = effectiveFrom!;
      const to = effectiveTo ?? null;
      const own = shiftAssignments.filter((assignment) => assignment.employeeId === employee.id);
      // The open-ended assignment is closed the day before the new one starts…
      const open = own.find(
        (assignment) => assignment.effectiveTo === null && assignment.effectiveFrom < from,
      );
      // …anything else that intersects the new range is a conflict.
      const overlapping = own.find(
        (assignment) =>
          assignment !== open &&
          assignment.effectiveFrom <= (to ?? '9999-12-31') &&
          (assignment.effectiveTo ?? '9999-12-31') >= from,
      );
      if (overlapping) {
        throw errors.conflict('This assignment overlaps another shift assignment for the same employee', [
          { path: 'effectiveFrom', message: 'Overlaps an existing shift assignment' },
        ]);
      }
      if (open) shiftAssignments.update(open.id, { effectiveTo: addCalendarDays(from, -1) });

      const row: ShiftAssignmentRow = {
        id: newId(),
        employeeId: employee.id,
        shiftId: shift!.id,
        effectiveFrom: from,
        effectiveTo: to,
        createdAt: nowIso(),
      };
      shiftAssignments.insert(row);
      recordAudit(
        context.user,
        'shift_assignment.created',
        'employee',
        employee.id,
        { shiftId: row.shiftId, effectiveFrom: from, effectiveTo: to },
        context.requestId,
      );
      return created(serializeAssignment(row));
    }),
  ),

  http.delete(
    apiUrl('/employees/:employeeId/shift-assignments/:assignmentId'),
    route({ anyOf: ['employees:manage'] }, (context) => {
      const employee = findInScope(context, 'employees:manage');
      const assignment = shiftAssignments.get(context.params.assignmentId);
      if (!assignment || assignment.employeeId !== employee.id) throw errors.notFound('Shift assignment');
      if (assignment.effectiveFrom <= mockToday()) {
        throw errors.conflict(
          'Only future-dated assignments can be removed. End a current assignment by assigning a new shift.',
        );
      }
      shiftAssignments.remove(assignment.id);
      recordAudit(
        context.user,
        'shift_assignment.deleted',
        'employee',
        employee.id,
        { assignmentId: assignment.id },
        context.requestId,
      );
      return noContent();
    }),
  ),
];
