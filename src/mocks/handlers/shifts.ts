import { http } from 'msw';
import type { BreakPolicy } from '@/types/api';
import { recordAudit } from '../db/seeds/audit';
import { mockToday, serializeShift, shiftAssignments, shifts, type ShiftRow } from '../db/seeds/workforce';
import { newId, nowIso } from '../db/store';
import { Validator, apiUrl, created, errors, matchesText, noContent, ok, paginate, route } from '../http';

/**
 * Shifts mock. Phase A only needs `GET /shifts` (the employee "assign shift" picker); the
 * write endpoints are provided as a starting point for the Shifts feature.
 */

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutes(time: string): number {
  const [hours = 0, mins = 0] = time.split(':').map(Number);
  return hours * 60 + mins;
}

function findShift(id: string | undefined): ShiftRow {
  const shift = shifts.get(id);
  if (!shift) throw errors.notFound('Shift');
  return shift;
}

function validate(body: Record<string, unknown>, existing: ShiftRow | null) {
  const validator = new Validator(body);
  const need = (path: string) => existing === null || body[path] !== undefined;
  const name = need('name') ? validator.string('name', { min: 2, max: 80 }) : undefined;
  const startLocalTime = need('startLocalTime') ? validator.string('startLocalTime') : undefined;
  const endLocalTime = need('endLocalTime') ? validator.string('endLocalTime') : undefined;
  if (startLocalTime && !TIME.test(startLocalTime))
    validator.fail('startLocalTime', 'Must be a time (HH:mm)');
  if (endLocalTime && !TIME.test(endLocalTime)) validator.fail('endLocalTime', 'Must be a time (HH:mm)');

  let workDays: number[] | undefined;
  if (need('workDays')) {
    const value = body.workDays;
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
    ) {
      validator.fail('workDays', 'Choose at least one day (1 = Monday … 7 = Sunday)');
    } else {
      workDays = [...new Set(value as number[])].sort((a, b) => a - b);
    }
  }

  let lateGraceMinutes: number | undefined;
  if (body.lateGraceMinutes !== undefined) {
    const value = body.lateGraceMinutes;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 240) {
      validator.fail('lateGraceMinutes', 'Must be a whole number between 0 and 240');
    } else {
      lateGraceMinutes = value;
    }
  }

  let breakPolicy: BreakPolicy | undefined;
  if (body.breakPolicy !== undefined) {
    const value = body.breakPolicy as Partial<BreakPolicy> | null;
    const types = value?.paidBreakTypes;
    const cap = value?.paidBreakMinutesCap;
    if (!value || !Array.isArray(types) || types.some((type) => !['MEAL', 'REST', 'OTHER'].includes(type))) {
      validator.fail('breakPolicy.paidBreakTypes', 'Must be a list of MEAL, REST or OTHER');
    } else if (cap !== null && (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 0 || cap > 480)) {
      validator.fail('breakPolicy.paidBreakMinutesCap', 'Must be a whole number between 0 and 480, or empty for no cap');
    } else {
      breakPolicy = { paidBreakTypes: [...new Set(types)], paidBreakMinutesCap: cap ?? null };
    }
  }
  // PATCH only: `status: "ACTIVE"` restores an archived shift (§9a).
  const status =
    existing === null ? undefined : validator.oneOf('status', ['ACTIVE', 'ARCHIVED'] as const, { optional: true });
  validator.assert();

  if (
    name &&
    shifts.find((row) => row.id !== existing?.id && row.name.toLowerCase() === name.toLowerCase())
  ) {
    throw errors.conflict('A shift with this name already exists', [
      { path: 'name', message: 'A shift with this name already exists' },
    ]);
  }
  return {
    name,
    startLocalTime,
    endLocalTime,
    workDays,
    lateGraceMinutes,
    breakPolicy,
    status,
  };
}

function derive(start: string, end: string) {
  const isOvernight = minutes(end) <= minutes(start);
  const scheduledMinutes = (minutes(end) - minutes(start) + (isOvernight ? 1440 : 0)) % 1441;
  return { isOvernight, scheduledMinutes };
}

export const handlers = [
  http.get(
    apiUrl('/shifts'),
    // Also readable as reference data with employees:read (§9a).
    route({ anyOf: ['shifts:read', 'employees:read'] }, ({ query }) => {
      const status = query.get('status');
      const rows = shifts
        .filter((shift) => (!status || shift.status === status) && matchesText(query.get('q'), shift.name))
        .map(serializeShift);
      return paginate(rows, query, {
        sortable: { name: (shift) => shift.name, createdAt: (shift) => shift.createdAt },
        defaultSort: 'name:asc',
      });
    }),
  ),

  http.post(
    apiUrl('/shifts'),
    route({ anyOf: ['shifts:manage'], orgWide: true }, ({ body, user, requestId }) => {
      const fields = validate(body, null);
      const now = nowIso();
      const row: ShiftRow = {
        id: newId(),
        name: fields.name!,
        startLocalTime: fields.startLocalTime!,
        endLocalTime: fields.endLocalTime!,
        workDays: fields.workDays!,
        lateGraceMinutes: fields.lateGraceMinutes ?? 10,
        breakPolicy: fields.breakPolicy ?? { paidBreakTypes: [], paidBreakMinutesCap: null },
        ...derive(fields.startLocalTime!, fields.endLocalTime!),
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      };
      shifts.insert(row);
      recordAudit(user, 'shift.created', 'shift', row.id, { name: row.name }, requestId);
      return created(serializeShift(row));
    }),
  ),

  http.get(
    apiUrl('/shifts/:shiftId'),
    route({ anyOf: ['shifts:read', 'employees:read'] }, ({ params }) =>
      ok(serializeShift(findShift(params.shiftId))),
    ),
  ),

  http.patch(
    apiUrl('/shifts/:shiftId'),
    route({ anyOf: ['shifts:manage'], orgWide: true }, ({ params, body, user, requestId }) => {
      const shift = findShift(params.shiftId);
      const fields = validate(body, shift);
      const start = fields.startLocalTime ?? shift.startLocalTime;
      const end = fields.endLocalTime ?? shift.endLocalTime;
      shifts.update(shift.id, {
        ...(fields.name !== undefined ? { name: fields.name } : {}),
        ...(fields.workDays !== undefined ? { workDays: fields.workDays } : {}),
        ...(fields.lateGraceMinutes !== undefined ? { lateGraceMinutes: fields.lateGraceMinutes } : {}),
        ...(fields.breakPolicy !== undefined ? { breakPolicy: fields.breakPolicy } : {}),
        ...(fields.status !== undefined ? { status: fields.status } : {}),
        startLocalTime: start,
        endLocalTime: end,
        ...derive(start, end),
        updatedAt: nowIso(),
      });
      recordAudit(user, 'shift.updated', 'shift', shift.id, { changed: Object.keys(body) }, requestId);
      return ok(serializeShift(shift));
    }),
  ),

  // DELETE archives; refused while the shift has current or future assignments.
  http.delete(
    apiUrl('/shifts/:shiftId'),
    route({ anyOf: ['shifts:manage'], orgWide: true }, ({ params, user, requestId }) => {
      const shift = findShift(params.shiftId);
      const today = mockToday();
      const inUse = shiftAssignments.filter(
        (assignment) =>
          assignment.shiftId === shift.id &&
          (assignment.effectiveTo === null || assignment.effectiveTo >= today),
      ).length;
      if (inUse > 0) {
        throw errors.conflict(
          `This shift has ${inUse} current or future assignment${inUse === 1 ? '' : 's'} and cannot be archived yet.`,
        );
      }
      shifts.update(shift.id, { status: 'ARCHIVED', updatedAt: nowIso() });
      recordAudit(user, 'shift.archived', 'shift', shift.id, null, requestId);
      return noContent();
    }),
  ),
];
