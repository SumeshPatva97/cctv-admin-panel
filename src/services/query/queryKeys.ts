/**
 * Query-key factory. Every server resource gets the same shape so invalidation is predictable:
 *
 *   qk.employees.all                → ['employees']                       (everything for the resource)
 *   qk.employees.lists()            → ['employees', 'list']
 *   qk.employees.list(params)       → ['employees', 'list', params]
 *   qk.employees.detail(id)         → ['employees', 'detail', id]
 *   qk.employees.sub(id, 'shift-assignments') → ['employees', 'detail', id, 'shift-assignments']
 *   qk.dashboard.custom('summary', date)      → ['dashboard', 'summary', date]
 *
 * Invalidate with the broadest key that is correct, usually `qk.<resource>.all`.
 */
export interface ResourceKeys<Name extends string> {
  all: readonly [Name];
  lists: () => readonly [Name, 'list'];
  list: (params?: unknown) => readonly [Name, 'list', unknown];
  details: () => readonly [Name, 'detail'];
  detail: (id: string) => readonly [Name, 'detail', string];
  sub: (id: string, child: string, params?: unknown) => readonly unknown[];
  custom: (...parts: unknown[]) => readonly unknown[];
}

export function resourceKeys<Name extends string>(name: Name): ResourceKeys<Name> {
  return {
    all: [name] as const,
    lists: () => [name, 'list'] as const,
    list: (params) => [name, 'list', params ?? {}] as const,
    details: () => [name, 'detail'] as const,
    detail: (id) => [name, 'detail', id] as const,
    sub: (id, child, params) =>
      params === undefined ? [name, 'detail', id, child] : [name, 'detail', id, child, params],
    custom: (...parts) => [name, ...parts],
  };
}

export const qk = {
  auth: resourceKeys('auth'),
  organization: resourceKeys('organization'),
  sites: resourceKeys('sites'),
  users: resourceKeys('users'),
  roles: resourceKeys('roles'),
  permissions: resourceKeys('permissions'),
  departments: resourceKeys('departments'),
  employees: resourceKeys('employees'),
  shifts: resourceKeys('shifts'),
  attendance: resourceKeys('attendance'),
  corrections: resourceKeys('corrections'),
  dashboard: resourceKeys('dashboard'),
  reports: resourceKeys('reports'),
  auditLogs: resourceKeys('audit-logs'),
  cameras: resourceKeys('cameras'),
  streamSessions: resourceKeys('stream-sessions'),
} as const;

export type QueryKeyResource = keyof typeof qk;
