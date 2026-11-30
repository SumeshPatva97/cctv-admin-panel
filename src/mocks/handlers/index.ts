import type { RequestHandler } from 'msw';

/**
 * Every `src/mocks/handlers/<feature>.ts` that exports `handlers` is picked up automatically.
 * To mock a new feature, add a file — do not edit this one.
 *
 * Files are applied in alphabetical order; within a file, order is as written (put static
 * paths like `/employees/me` before parameterised ones like `/employees/:employeeId`).
 */
const modules = import.meta.glob<{ handlers?: RequestHandler[] }>(['./*.ts', '!./index.ts'], { eager: true });

export const handlers: RequestHandler[] = Object.keys(modules)
  .sort()
  .flatMap((path) => modules[path]?.handlers ?? []);
