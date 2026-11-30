import type { Permission } from '@/types/api';

/**
 * Lays the flat permission catalog out as a matrix: one row per area, with View / Manage
 * columns and an "Additional" column for everything else. Built from whatever the API
 * returns, so new permission keys show up without a frontend change.
 */
export type MatrixColumn = 'view' | 'manage' | 'additional';

export interface MatrixCell {
  key: string;
  /** Short checkbox label. */
  label: string;
  description: string;
}

export interface MatrixRow {
  id: string;
  label: string;
  cells: Record<MatrixColumn, MatrixCell[]>;
}

const AREA_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  employees: 'Employees',
  departments: 'Departments',
  shifts: 'Shifts',
  attendance: 'Attendance',
  reports: 'Reports',
  cameras: 'Cameras',
  sites: 'Sites',
  users: 'Users',
  roles: 'Roles',
  audit: 'Audit log',
  settings: 'Settings',
};

/** Permissions that belong to another area's row. */
const AREA_ALIASES: Record<string, string> = { corrections: 'attendance' };

const ACTION_LABELS: Record<string, string> = {
  read: 'View',
  view: 'View',
  manage: 'Manage',
  self: 'Record own',
  review: 'Review corrections',
  export: 'Export CSV',
  view_live: 'Watch live',
};

function humanize(value: string): string {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function buildPermissionMatrix(catalog: readonly Permission[]): MatrixRow[] {
  const rows = new Map<string, MatrixRow>();
  for (const permission of catalog) {
    const [rawArea = permission.key, action = ''] = permission.key.split(':');
    const area = AREA_ALIASES[rawArea] ?? rawArea;
    let row = rows.get(area);
    if (!row) {
      row = {
        id: area,
        label: AREA_LABELS[area] ?? humanize(area),
        cells: { view: [], manage: [], additional: [] },
      };
      rows.set(area, row);
    }
    const column: MatrixColumn =
      area === rawArea && (action === 'read' || action === 'view')
        ? 'view'
        : area === rawArea && action === 'manage'
          ? 'manage'
          : 'additional';
    row.cells[column].push({
      key: permission.key,
      label: ACTION_LABELS[action] ?? humanize(action || permission.key),
      description: permission.description,
    });
  }
  return [...rows.values()];
}

export const DATA_SCOPE_OPTIONS = [
  {
    value: 'ORGANIZATION',
    label: 'Organization',
    description: 'All employees (or one site when the role is granted for a site)',
  },
  { value: 'TEAM', label: 'Team', description: "The user's direct reports and the departments they manage" },
  { value: 'SELF', label: 'Self', description: "Only the user's own records" },
] as const;

export function dataScopeLabel(scope: string): string {
  return DATA_SCOPE_OPTIONS.find((option) => option.value === scope)?.label ?? scope;
}
