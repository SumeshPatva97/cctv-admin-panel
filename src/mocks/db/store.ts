/**
 * Tiny in-memory database for the mock API (development + tests only).
 *
 * Each feature declares its own collections next to its seed data:
 *
 *   // src/mocks/db/seeds/cameras.ts
 *   export const cameras = defineCollection<CameraRow>('cameras', () => [ …seed rows… ]);
 *
 * and its handlers import that collection directly. There is no shared index to edit.
 * Rows are seeded lazily on first access; `resetDb()` (called between tests) throws all
 * data away so the next access re-seeds.
 */
export interface Collection<T extends { id: string }> {
  readonly name: string;
  /** Live array of rows (do not mutate; use insert/update/remove). */
  all(): readonly T[];
  get(id: string | null | undefined): T | undefined;
  find(predicate: (row: T) => boolean): T | undefined;
  filter(predicate: (row: T) => boolean): T[];
  insert(row: T): T;
  /** Shallow-merges `patch` into the row. Returns the updated row, or `undefined` if missing. */
  update(id: string, patch: Partial<T>): T | undefined;
  remove(id: string): boolean;
}

interface Entry {
  seed: () => { id: string }[];
  rows: { id: string }[] | null;
}

const registry = new Map<string, Entry>();
const resetHooks = new Set<() => void>();

export function defineCollection<T extends { id: string }>(name: string, seed: () => T[]): Collection<T> {
  if (!registry.has(name)) registry.set(name, { seed, rows: null });
  const entry = registry.get(name)!;
  const rows = (): T[] => {
    entry.rows ??= entry.seed();
    return entry.rows as T[];
  };

  return {
    name,
    all: rows,
    get: (id) => (id ? rows().find((row) => row.id === id) : undefined),
    find: (predicate) => rows().find(predicate),
    filter: (predicate) => rows().filter(predicate),
    insert(row) {
      rows().push(row);
      return row;
    },
    update(id, patch) {
      const row = rows().find((candidate) => candidate.id === id);
      if (!row) return undefined;
      Object.assign(row, patch);
      return row;
    },
    remove(id) {
      const list = rows();
      const index = list.findIndex((row) => row.id === id);
      if (index === -1) return false;
      list.splice(index, 1);
      return true;
    },
  };
}

/** Register extra state to clear on `resetDb()` (sessions, counters, …). */
export function onDbReset(hook: () => void): void {
  resetHooks.add(hook);
}

/** Drop all data; collections re-seed on next access. */
export function resetDb(): void {
  for (const entry of registry.values()) entry.rows = null;
  for (const hook of resetHooks) hook();
}

/** Deterministic UUID for seed rows: `seedId(0xe, 12)` → `00000000-0000-4000-800e-000000000012`. */
export function seedId(namespace: number, n: number): string {
  return `00000000-0000-4000-8${namespace.toString(16).padStart(3, '0')}-${String(n).padStart(12, '0')}`;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}
