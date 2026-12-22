import type { AuditLog } from '@/types/api';
import { DEPARTMENT_IDS, SHIFT_IDS, SITE_IDS, USER_IDS, employeeId } from '../ids';
import { defineCollection, newId, nowIso, seedId } from '../store';
import { users, type UserRow } from './identity';

/* Synthetic audit trail. Mock mutations append to it via `recordAudit`. */

export interface AuditRow extends Omit<AuditLog, 'actor'> {
  actorUserId: string | null;
}

interface SeedEvent {
  actor: keyof typeof USER_IDS | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
}

const EVENTS: SeedEvent[] = [
  {
    actor: 'superadmin',
    action: 'auth.login',
    entityType: 'user',
    entityId: USER_IDS.superadmin,
    metadata: { method: 'password' },
  },
  {
    actor: 'superadmin',
    action: 'organization.updated',
    entityType: 'organization',
    entityId: null,
    metadata: {
      changed: ['settings.defaultLateGraceMinutes'],
      before: { defaultLateGraceMinutes: 5 },
      after: { defaultLateGraceMinutes: 10 },
    },
  },
  {
    actor: 'admin',
    action: 'employee.created',
    entityType: 'employee',
    entityId: employeeId(25),
    metadata: { employeeCode: 'EMP-0025' },
  },
  {
    actor: 'admin',
    action: 'employee.updated',
    entityType: 'employee',
    entityId: employeeId(21),
    metadata: { changed: ['status'], before: { status: 'ACTIVE' }, after: { status: 'INACTIVE' } },
  },
  {
    actor: 'admin',
    action: 'shift_assignment.created',
    entityType: 'employee',
    entityId: employeeId(4),
    metadata: { shiftId: SHIFT_IDS.day, effectiveFrom: '2026-06-01' },
  },
  {
    actor: 'manager',
    action: 'auth.login',
    entityType: 'user',
    entityId: USER_IDS.manager,
    metadata: { method: 'password' },
  },
  {
    actor: 'manager',
    action: 'correction.approved',
    entityType: 'correction_request',
    entityId: seedId(0xa, 1),
    metadata: { employeeId: employeeId(9), note: 'Badge reader was offline.' },
  },
  {
    actor: 'operator',
    action: 'camera.stream_started',
    entityType: 'camera',
    entityId: seedId(0xb, 2),
    metadata: { sessionTtlSeconds: 300 },
  },
  {
    actor: 'admin',
    action: 'user.created',
    entityType: 'user',
    entityId: USER_IDS.newhire,
    metadata: { email: 'newhire@demo.local', roles: ['EMPLOYEE'] },
  },
  {
    actor: 'superadmin',
    action: 'role.created',
    entityType: 'role',
    entityId: seedId(0x3, 7),
    metadata: { name: 'Site Supervisor', permissions: 5 },
  },
  {
    actor: 'admin',
    action: 'department.archived',
    entityType: 'department',
    entityId: DEPARTMENT_IDS.legacy,
    metadata: null,
  },
  {
    actor: 'admin',
    action: 'site.updated',
    entityType: 'site',
    entityId: SITE_IDS.outlet,
    metadata: { changed: ['status'], after: { status: 'ARCHIVED' } },
  },
  {
    actor: null,
    action: 'auth.login_failed',
    entityType: 'user',
    entityId: null,
    metadata: { reason: 'INVALID_CREDENTIALS' },
  },
  {
    actor: 'admin',
    action: 'user.sessions_revoked',
    entityType: 'user',
    entityId: USER_IDS.disabled,
    metadata: null,
  },
  {
    actor: 'admin',
    action: 'attendance.adjusted',
    entityType: 'attendance_day',
    entityId: seedId(0xc, 14),
    metadata: { employeeId: employeeId(13), reason: 'Forgot to check out', change: { type: 'EDIT_SESSION' } },
  },
  {
    actor: 'auditor',
    action: 'report.exported',
    entityType: 'report',
    entityId: null,
    metadata: { report: 'attendance', rows: 412 },
  },
  {
    actor: 'admin',
    action: 'user.password_reset',
    entityType: 'user',
    entityId: USER_IDS.employee,
    metadata: null,
  },
  {
    actor: 'superadmin',
    action: 'user.updated',
    entityType: 'user',
    entityId: USER_IDS.disabled,
    metadata: { changed: ['status'], after: { status: 'DISABLED' } },
  },
];

export const auditLogs = defineCollection<AuditRow>('auditLogs', () => {
  const rows: AuditRow[] = [];
  const now = Date.now();
  // Three passes over the event list, spread over the last ~3 weeks, newest first.
  for (let i = 0; i < EVENTS.length * 3; i++) {
    const event = EVENTS[i % EVENTS.length]!;
    const minutesAgo = 12 + i * 547;
    rows.push({
      id: seedId(0x9, i + 1),
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId,
      actorUserId: event.actor ? USER_IDS[event.actor] : null,
      metadata: event.metadata,
      requestId: `req_seed${String(i + 1).padStart(4, '0')}`,
      ipAddress: event.actor ? `10.20.${(i % 4) + 1}.${((i * 7) % 250) + 2}` : '203.0.113.24',
      createdAt: new Date(now - minutesAgo * 60_000).toISOString(),
    });
  }
  return rows;
});

export function serializeAudit(row: AuditRow): AuditLog {
  const actor = users.get(row.actorUserId);
  const { actorUserId: _actorUserId, ...rest } = row;
  return { ...rest, actor: actor ? { id: actor.id, fullName: actor.fullName, email: actor.email } : null };
}

/** Append an audit entry for a mock mutation. */
export function recordAudit(
  actor: UserRow | null,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> | null = null,
  requestId: string | null = null,
): void {
  auditLogs.insert({
    id: newId(),
    action,
    entityType,
    entityId,
    actorUserId: actor?.id ?? null,
    metadata,
    requestId,
    ipAddress: '127.0.0.1',
    createdAt: nowIso(),
  });
}
