import { delay, HttpResponse, type DefaultBodyType, type HttpResponseResolver, type PathParams } from 'msw';
import { env } from '@/lib/env';
import type { ApiErrorCode, ApiErrorDetail, PageMeta, PermissionKey } from '@/types/api';
import { buildMe, hasOrgWidePermission, permissionsOf, users, type UserRow } from './db/seeds/identity';
import { mockSession } from './session';

/**
 * Helpers for writing mock API handlers that follow the contract (envelopes, error codes,
 * CSRF, session, permissions, pagination). See `src/mocks/handlers/employees.ts` for usage.
 */

/** Absolute URL of an API path, e.g. `apiUrl('/employees/:employeeId')`. */
export function apiUrl(path: string): string {
  return `${env.apiBaseUrl}${path}`;
}

let requestCounter = 0;
function nextRequestId(): string {
  return `req_mock${String(++requestCounter).padStart(6, '0')}`;
}

/** Thrown inside a resolver to answer with a contract error. */
export class MockApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: ApiErrorDetail[],
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export const errors = {
  validation: (details: ApiErrorDetail[]) =>
    new MockApiError(400, 'VALIDATION_ERROR', 'Request validation failed', details),
  unauthenticated: () => new MockApiError(401, 'UNAUTHENTICATED', 'Authentication required'),
  forbidden: (message = 'You do not have permission to perform this action') =>
    new MockApiError(403, 'FORBIDDEN', message),
  notFound: (what = 'Resource') => new MockApiError(404, 'NOT_FOUND', `${what} not found`),
  conflict: (message: string, details?: ApiErrorDetail[]) =>
    new MockApiError(409, 'CONFLICT', message, details),
  unprocessable: (message: string, details?: ApiErrorDetail[]) =>
    new MockApiError(422, 'UNPROCESSABLE', message, details),
};

function errorResponse(error: MockApiError, requestId: string): Response {
  return HttpResponse.json(
    {
      error: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.details ? { details: error.details } : {}),
      },
    },
    { status: error.status, headers: { 'X-Request-Id': requestId, ...error.headers } },
  );
}

/** A standalone contract error response (for `server.use(...)` overrides in tests). */
export function apiErrorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: ApiErrorDetail[],
  headers?: Record<string, string>,
): Response {
  return errorResponse(new MockApiError(status, code, message, details, headers), nextRequestId());
}

/** `{ data }` envelope. */
export function ok<T>(data: T, status = 200): Response {
  return HttpResponse.json({ data }, { status, headers: { 'X-Request-Id': nextRequestId() } });
}

export function created<T>(data: T): Response {
  return ok(data, 201);
}

export function noContent(): Response {
  return new HttpResponse(null, { status: 204, headers: { 'X-Request-Id': nextRequestId() } });
}

export interface PaginateOptions<T> {
  /**
   * Sort allowlist: API field → value extractor. Unknown sort fields answer 400. An endpoint
   * without an allowlist cannot be sorted: like the API, it ignores a `sort` parameter.
   */
  sortable?: Record<string, (row: T) => string | number | null>;
  /** `field:asc|desc` applied when the request has no `sort`. */
  defaultSort?: string;
  /** Extra keys merged into `meta` (e.g. a report `summary`). */
  meta?: Record<string, unknown>;
}

/** `{ data, meta }` envelope with contract paging (`page`, `pageSize` ≤ 100, `sort`). */
export function paginate<T>(
  rows: readonly T[],
  query: URLSearchParams,
  options: PaginateOptions<T> = {},
): Response {
  const details: ApiErrorDetail[] = [];
  const page = query.has('page') ? Number(query.get('page')) : 1;
  const pageSize = query.has('pageSize') ? Number(query.get('pageSize')) : 20;
  if (!Number.isInteger(page) || page < 1)
    details.push({ path: 'page', message: 'Must be a positive integer' });
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    details.push({ path: 'pageSize', message: 'Must be between 1 and 100' });
  }

  const sorted = [...rows];
  const sort = options.sortable ? (query.get('sort') ?? options.defaultSort) : undefined;
  if (sort) {
    const [field = '', direction = 'asc', ...rest] = sort.split(':');
    const extract = options.sortable?.[field];
    if (!extract || rest.length > 0 || (direction !== 'asc' && direction !== 'desc')) {
      details.push({
        path: 'sort',
        message: `Invalid sort. Use "<field>:asc|desc" with one of: ${Object.keys(options.sortable ?? {}).join(', ')}`,
      });
    } else {
      const factor = direction === 'desc' ? -1 : 1;
      sorted.sort((a, b) => {
        const left = extract(a);
        const right = extract(b);
        if (left === right) return 0;
        if (left === null) return 1;
        if (right === null) return -1;
        return (
          (typeof left === 'number' && typeof right === 'number'
            ? left - right
            : String(left).localeCompare(String(right))) * factor
        );
      });
    }
  }
  if (details.length > 0) throw errors.validation(details);

  const total = sorted.length;
  const meta: PageMeta = { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  const data = sorted.slice((page - 1) * pageSize, page * pageSize);
  return HttpResponse.json(
    { data, meta: { ...meta, ...options.meta } },
    { headers: { 'X-Request-Id': nextRequestId() } },
  );
}

/** Case-insensitive "contains" over several fields, for `q` filters. */
export function matchesText(q: string | null, ...fields: (string | null | undefined)[]): boolean {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((field) => field?.toLowerCase().includes(needle));
}

export interface RouteContext<Body = Record<string, unknown>> {
  request: Request;
  params: Record<string, string>;
  /** Parsed search params. */
  query: URLSearchParams;
  /** Parsed JSON body (`{}` when the request has none). */
  body: Body;
  /** The signed-in user row. Only meaningful for non-public routes. */
  user: UserRow;
  /** Permission keys of the signed-in user. */
  permissions: string[];
  requestId: string;
}

export interface RouteOptions {
  /** No session required (login, csrf, refresh). */
  public?: boolean;
  /** Caller must hold at least one of these. */
  anyOf?: readonly PermissionKey[];
  /**
   * Admin resources (users, roles, sites, departments, shifts, audit, settings) need the
   * permission through a grant that is not restricted to a site.
   */
  orgWide?: boolean;
  /** `/auth/*` routes stay usable while the account is restricted. */
  allowRestricted?: boolean;
}

const isTest = import.meta.env.MODE === 'test';

/**
 * Wrap a resolver with everything the real API does before business logic: CSRF check on
 * mutations, session check, account restrictions, permission check, JSON parsing and
 * contract error formatting.
 */
export function route<Body = Record<string, unknown>>(
  options: RouteOptions,
  resolver: (context: RouteContext<Body>) => Response | Promise<Response>,
): HttpResponseResolver<PathParams, DefaultBodyType, undefined> {
  return async ({ request, params }) => {
    const requestId = nextRequestId();
    try {
      // A little latency in the browser so loading states are visible; none in tests.
      if (!isTest) await delay(180);

      const method = request.method.toUpperCase();
      const isMutation = method !== 'GET' && method !== 'HEAD';
      if (isMutation && !mockSession.isValidCsrf(request.headers.get('X-CSRF-Token'))) {
        throw new MockApiError(403, 'CSRF_FAILED', 'Missing or invalid CSRF token');
      }

      let user = undefined as unknown as UserRow;
      let permissions: string[] = [];
      if (!options.public) {
        if (mockSession.revoked) throw new MockApiError(401, 'SESSION_REVOKED', 'Session has been revoked');
        const row = users.get(mockSession.userId);
        if (!row || mockSession.accessExpired || row.status !== 'ACTIVE') throw errors.unauthenticated();
        user = row;
        permissions = permissionsOf(row);

        if (!options.allowRestricted) {
          const me = buildMe(row);
          if (me.mustChangePassword) {
            throw new MockApiError(
              403,
              'PASSWORD_CHANGE_REQUIRED',
              'You must change your password before continuing',
            );
          }
          if (me.mfaEnrollmentRequired) {
            throw new MockApiError(
              403,
              'MFA_ENROLLMENT_REQUIRED',
              'You must set up two-factor authentication before continuing',
            );
          }
        }

        if (options.anyOf && options.anyOf.length > 0) {
          const allowed = options.anyOf.some((permission) =>
            options.orgWide ? hasOrgWidePermission(row, permission) : permissions.includes(permission),
          );
          if (!allowed) throw errors.forbidden();
        }
      }

      let body = {} as Body;
      if (isMutation) {
        const text = await request.text();
        if (text) {
          try {
            body = JSON.parse(text) as Body;
          } catch {
            throw errors.validation([{ path: '', message: 'Body must be valid JSON' }]);
          }
        }
      }

      return await resolver({
        request,
        params: params as Record<string, string>,
        query: new URL(request.url).searchParams,
        body,
        user,
        permissions,
        requestId,
      });
    } catch (error) {
      if (error instanceof MockApiError) return errorResponse(error, requestId);
      console.error('[mock api] unhandled error', error);
      return errorResponse(new MockApiError(500, 'INTERNAL_ERROR', 'Internal server error'), requestId);
    }
  };
}

/* ------------------------------------------------------------------ */
/* Small validation toolkit for request bodies                          */
/* ------------------------------------------------------------------ */

export class Validator {
  readonly details: ApiErrorDetail[] = [];

  constructor(private readonly body: Record<string, unknown>) {}

  fail(path: string, message: string): void {
    this.details.push({ path, message });
  }

  /** Required non-empty trimmed string. */
  string(path: string, options: { min?: number; max?: number; optional?: boolean } = {}): string | undefined {
    const value = this.body[path];
    if (value === undefined || value === null || value === '') {
      if (!options.optional) this.fail(path, 'Required');
      return undefined;
    }
    if (typeof value !== 'string') {
      this.fail(path, 'Must be a string');
      return undefined;
    }
    const text = value.trim();
    if (!text && !options.optional) this.fail(path, 'Required');
    if (options.min !== undefined && text.length < options.min)
      this.fail(path, `Must be at least ${options.min} characters`);
    if (options.max !== undefined && text.length > options.max)
      this.fail(path, `Must be at most ${options.max} characters`);
    return text;
  }

  /** Optional nullable string: `undefined` = not sent, `null` = clear. */
  nullableString(path: string, options: { max?: number } = {}): string | null | undefined {
    const value = this.body[path];
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value !== 'string') {
      this.fail(path, 'Must be a string');
      return undefined;
    }
    if (options.max !== undefined && value.length > options.max)
      this.fail(path, `Must be at most ${options.max} characters`);
    return value.trim();
  }

  email(path: string, options: { optional?: boolean } = {}): string | null | undefined {
    const value = options.optional ? this.nullableString(path) : this.string(path);
    if (typeof value === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      this.fail(path, 'Invalid email');
    return typeof value === 'string' ? value.toLowerCase() : value;
  }

  date(path: string): string | null | undefined {
    const value = this.nullableString(path);
    if (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(value))
      this.fail(path, 'Must be a date (YYYY-MM-DD)');
    return value;
  }

  oneOf<T extends string>(
    path: string,
    allowed: readonly T[],
    options: { optional?: boolean } = {},
  ): T | undefined {
    const value = this.body[path];
    if (value === undefined && options.optional) return undefined;
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      this.fail(path, `Must be one of: ${allowed.join(', ')}`);
      return undefined;
    }
    return value as T;
  }

  /** Throws `400 VALIDATION_ERROR` when anything failed. */
  assert(): void {
    if (this.details.length > 0) throw errors.validation(this.details);
  }
}
