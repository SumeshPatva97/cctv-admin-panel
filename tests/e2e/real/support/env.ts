/** Where the real-stack suite finds its servers (shared by the Playwright config and the tests). */
export const API_PORT = Number(process.env.E2E_API_PORT ?? 4200);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5173);
export const API_ORIGIN = `http://localhost:${API_PORT}`;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_BASE = `${API_ORIGIN}/api/v1`;

/** Password of the six seed logins (development seed of cctv-api). */
export const SEED_PASSWORD = 'ChangeMe!12345';

export const SEED_USERS = {
  superadmin: 'superadmin@demo.local',
  admin: 'admin@demo.local',
  manager: 'manager@demo.local',
  operator: 'operator@demo.local',
  employee: 'employee@demo.local',
  auditor: 'auditor@demo.local',
} as const;

export type SeedRole = keyof typeof SEED_USERS;

/** Unique per test run, so reruns against a reused stack never collide on names or codes. */
export const RUN_ID = Date.now().toString(36).slice(-6).toUpperCase();

let sequence = 0;
/** `unique('Dept')` → `Dept K3F9A2-1`. */
export function unique(label: string): string {
  sequence += 1;
  return `${label} ${RUN_ID}-${sequence}`;
}
