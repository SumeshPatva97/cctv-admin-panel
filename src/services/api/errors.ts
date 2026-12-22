import type { ApiErrorCode, ApiErrorDetail } from '@/types/api';

/** Codes produced by the client itself (never sent by the API). */
export type ClientErrorCode = 'NETWORK_ERROR' | 'UNKNOWN_ERROR';

export type ErrorCode = ApiErrorCode | ClientErrorCode;

export interface ApiErrorInit {
  code: ErrorCode | (string & {});
  message: string;
  status: number;
  details?: ApiErrorDetail[];
  requestId?: string | null;
  retryAfterSeconds?: number | null;
}

/**
 * The single error type thrown by the API client. `code` is the contract error code
 * (or `NETWORK_ERROR` / `UNKNOWN_ERROR` for failures that never produced a contract body).
 */
export class ApiError extends Error {
  readonly code: ErrorCode | (string & {});
  readonly status: number;
  readonly details: ApiErrorDetail[];
  readonly requestId: string | null;
  /** From `details[0].retryAfterSeconds` (lockout) or the `Retry-After` header (rate limit). */
  readonly retryAfterSeconds: number | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status;
    this.details = init.details ?? [];
    this.requestId = init.requestId ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }

  is(...codes: ErrorCode[]): boolean {
    return (codes as string[]).includes(this.code);
  }

  /**
   * `details[]` entries that point at a field, as `{ path: message }`.
   *
   * A uniqueness `409 CONFLICT` is explained by the error's own message ("A department with this
   * name already exists"); its detail only names the field ("Must be unique"). The field gets
   * the explanation. Other conflicts keep their detail, which is the more specific text there.
   */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const detail of this.details) {
      if (typeof detail.path === 'string' && detail.path && !(detail.path in out)) {
        out[detail.path] =
          typeof detail.message === 'string' && detail.message ? detail.message : this.message;
      }
    }
    const paths = Object.keys(out);
    if (
      this.code === 'CONFLICT' &&
      paths.length === 1 &&
      this.message &&
      out[paths[0]!] === BARE_UNIQUE_DETAIL
    ) {
      out[paths[0]!] = this.message;
    }
    return out;
  }
}

/** What the API puts in `details[].message` of a uniqueness conflict. */
const BARE_UNIQUE_DETAIL = 'Must be unique';

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const FALLBACK_MESSAGES: Partial<Record<ErrorCode, string>> = {
  NETWORK_ERROR: 'Could not reach the server. Check your connection and try again.',
  UNKNOWN_ERROR: 'Something went wrong. Please try again.',
  INTERNAL_ERROR: 'The server ran into a problem. Please try again.',
  FORBIDDEN: 'You do not have permission to do that.',
  NOT_FOUND: 'That record could not be found.',
  UNAUTHENTICATED: 'Your session has expired. Sign in again to continue.',
  SESSION_REVOKED: 'Your session was ended. Sign in again to continue.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
  STREAMING_UNAVAILABLE: 'The streaming service is temporarily unavailable.',
};

/**
 * A message that is safe to show to the user. Contract errors carry user-readable messages;
 * 5xx and client-side failures get a generic one so internals are never surfaced.
 */
export function getErrorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (isApiError(error)) {
    if (error.status >= 500 || error.status === 0) {
      return FALLBACK_MESSAGES[error.code as ErrorCode] ?? FALLBACK_MESSAGES.INTERNAL_ERROR ?? fallback;
    }
    return error.message || FALLBACK_MESSAGES[error.code as ErrorCode] || fallback;
  }
  return fallback;
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const date = Date.parse(header);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/** Build an `ApiError` from a non-2xx response (contract envelope or anything else). */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const headerRequestId = response.headers.get('X-Request-Id');
  const headerRetryAfter = parseRetryAfter(response.headers.get('Retry-After'));

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  const envelope =
    body && typeof body === 'object' && 'error' in body ? (body as { error: unknown }).error : null;

  if (envelope && typeof envelope === 'object') {
    const e = envelope as {
      code?: unknown;
      message?: unknown;
      requestId?: unknown;
      details?: unknown;
    };
    const details = Array.isArray(e.details) ? (e.details as ApiErrorDetail[]) : [];
    const detailRetry = details.find((d) => typeof d?.retryAfterSeconds === 'number')?.retryAfterSeconds;
    return new ApiError({
      code: typeof e.code === 'string' ? e.code : 'UNKNOWN_ERROR',
      message: typeof e.message === 'string' ? e.message : 'Request failed',
      status: response.status,
      details,
      requestId: typeof e.requestId === 'string' ? e.requestId : headerRequestId,
      retryAfterSeconds: typeof detailRetry === 'number' ? detailRetry : headerRetryAfter,
    });
  }

  return new ApiError({
    code: response.status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN_ERROR',
    message: `Request failed with status ${response.status}`,
    status: response.status,
    requestId: headerRequestId,
    retryAfterSeconds: headerRetryAfter,
  });
}
