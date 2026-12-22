import type { ApiList, CsrfResponse, PageMeta } from '@/types/api';
import { ApiError, errorFromResponse } from './errors';

export type QueryValue = string | number | boolean | null | undefined | readonly (string | number)[];
export type QueryParams = Record<string, QueryValue>;

export interface RequestOptions {
  /** Appended as a query string. `undefined`, `null` and `''` are skipped. */
  query?: QueryParams;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /**
   * Sent as `Idempotency-Key`. The caller owns the key and must keep it stable across
   * retries of the same user action (see `useIdempotencyKey`).
   */
  idempotencyKey?: string;
  /** Do not attempt `/auth/refresh` on `401 UNAUTHENTICATED` (used by the auth endpoints). */
  skipAuthRefresh?: boolean;
}

export interface DownloadOptions extends RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** Used when the response has no `Content-Disposition` filename. */
  fallbackFilename?: string;
}

export interface DownloadResult {
  blob: Blob;
  filename: string;
}

export type SessionEndReason = 'expired' | 'revoked';
export type AccessRestriction = 'PASSWORD_CHANGE_REQUIRED' | 'MFA_ENROLLMENT_REQUIRED';

export interface ApiClientHandlers {
  /** The session is gone (refresh failed or `SESSION_REVOKED`); the app must return to login. */
  onSessionEnded?: (reason: SessionEndReason) => void;
  /** The API only allows `/auth/*` until the user fixes their account. */
  onAccessRestricted?: (restriction: AccessRestriction) => void;
  /**
   * A request was refused with `403 FORBIDDEN`. Usually the screen simply asked for something
   * out of reach, but it can also mean the user's roles were changed since `me` was loaded.
   */
  onPermissionDenied?: () => void;
}

export interface ApiClientConfig {
  baseUrl: string;
  fetch?: typeof fetch;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface InternalRequest extends RequestOptions {
  method: Method;
  path: string;
  body?: unknown;
  accept?: string;
}

function buildQuery(query: QueryParams | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length > 0) params.set(key, value.join(','));
    } else {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim());
    } catch {
      /* fall through to the plain filename */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() ?? null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function createApiClient(config: ApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const doFetch: typeof fetch = (input, init) => (config.fetch ?? globalThis.fetch)(input, init);

  let handlers: ApiClientHandlers = {};
  let csrfToken: string | null = null;
  let csrfInFlight: Promise<string> | null = null;
  let refreshInFlight: Promise<boolean> | null = null;

  async function transport(req: InternalRequest, csrf: string | null): Promise<Response> {
    const headers = new Headers(req.headers);
    headers.set('Accept', req.accept ?? 'application/json');
    if (req.body !== undefined) headers.set('Content-Type', 'application/json');
    if (csrf) headers.set('X-CSRF-Token', csrf);
    if (req.idempotencyKey) headers.set('Idempotency-Key', req.idempotencyKey);

    try {
      return await doFetch(`${baseUrl}${req.path}${buildQuery(req.query)}`, {
        method: req.method,
        headers,
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        credentials: 'include',
        signal: req.signal,
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ApiError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach the server. Check your connection and try again.',
        status: 0,
      });
    }
  }

  /** `GET /auth/csrf` (single-flight). `force` discards the cached token first. */
  function fetchCsrfToken(force = false): Promise<string> {
    if (force) csrfToken = null;
    if (csrfToken) return Promise.resolve(csrfToken);
    if (!csrfInFlight) {
      csrfInFlight = (async () => {
        const response = await transport({ method: 'GET', path: '/auth/csrf' }, null);
        if (!response.ok) throw await errorFromResponse(response);
        const body = (await response.json()) as { data: CsrfResponse };
        csrfToken = body.data.csrfToken;
        return csrfToken;
      })().finally(() => {
        csrfInFlight = null;
      });
    }
    return csrfInFlight;
  }

  /**
   * `POST /auth/refresh` (single-flight: concurrent 401s share one refresh).
   * Resolves `true` when the session was renewed, `false` when it is gone.
   * Network/5xx failures reject so a flaky connection never logs the user out.
   */
  function refreshSession(): Promise<boolean> {
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        try {
          await execute({ method: 'POST', path: '/auth/refresh', skipAuthRefresh: true });
          return true;
        } catch (error) {
          if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return false;
          throw error;
        }
      })().finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  async function execute(req: InternalRequest): Promise<Response> {
    const isMutation = req.method !== 'GET';
    let csrfRetried = false;
    let authRetried = false;

    for (;;) {
      const csrf = isMutation ? await fetchCsrfToken() : null;
      const response = await transport(req, csrf);
      if (response.ok) return response;

      const error = await errorFromResponse(response);

      if (error.code === 'CSRF_FAILED' && isMutation && !csrfRetried) {
        csrfRetried = true;
        await fetchCsrfToken(true);
        continue;
      }

      if (error.code === 'UNAUTHENTICATED' && !req.skipAuthRefresh) {
        if (!authRetried) {
          authRetried = true;
          if (await refreshSession()) continue;
        }
        handlers.onSessionEnded?.('expired');
        throw error;
      }

      if (error.code === 'SESSION_REVOKED' && !req.skipAuthRefresh) {
        handlers.onSessionEnded?.('revoked');
      } else if (error.code === 'PASSWORD_CHANGE_REQUIRED' || error.code === 'MFA_ENROLLMENT_REQUIRED') {
        handlers.onAccessRestricted?.(error.code as AccessRestriction);
      } else if (error.code === 'FORBIDDEN' && !req.skipAuthRefresh) {
        handlers.onPermissionDenied?.();
      }

      throw error;
    }
  }

  async function json<T>(req: InternalRequest): Promise<T> {
    const response = await execute(req);
    if (response.status === 204 || response.headers.get('Content-Length') === '0') return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError({
        code: 'UNKNOWN_ERROR',
        message: 'The server returned an unreadable response.',
        status: response.status,
        requestId: response.headers.get('X-Request-Id'),
      });
    }
  }

  async function resource<T>(req: InternalRequest): Promise<T> {
    const body = await json<{ data: T } | undefined>(req);
    return (body === undefined ? undefined : body.data) as T;
  }

  return {
    /** Register app-level reactions to session loss / restricted access. */
    setHandlers(next: ApiClientHandlers): void {
      handlers = next;
    },

    /** Fetch (or return the cached) CSRF token. Called once at boot. */
    ensureCsrfToken: () => fetchCsrfToken(false),

    /** Forget the CSRF token so the next mutation fetches a fresh one (after login/logout). */
    resetCsrfToken(): void {
      csrfToken = null;
    },

    refreshSession,

    /** `GET` a single resource; resolves the unwrapped `data`. */
    get<T>(path: string, options: RequestOptions = {}): Promise<T> {
      return resource<T>({ ...options, method: 'GET', path });
    },

    /** `GET` a list; resolves `{ data, meta }`. `M` extends the page meta (e.g. report summaries). */
    list<T, M extends PageMeta = PageMeta>(
      path: string,
      options: RequestOptions = {},
    ): Promise<ApiList<T, M>> {
      return json<ApiList<T, M>>({ ...options, method: 'GET', path });
    },

    post<T = void>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
      return resource<T>({ ...options, method: 'POST', path, body });
    },

    put<T = void>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
      return resource<T>({ ...options, method: 'PUT', path, body });
    },

    patch<T = void>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
      return resource<T>({ ...options, method: 'PATCH', path, body });
    },

    delete<T = void>(path: string, options: RequestOptions = {}): Promise<T> {
      return resource<T>({ ...options, method: 'DELETE', path });
    },

    /** Fetch a file (e.g. `POST /reports/exports` → CSV). Errors are still contract `ApiError`s. */
    async download(path: string, options: DownloadOptions = {}): Promise<DownloadResult> {
      const { method = 'GET', body, fallbackFilename = 'download', ...rest } = options;
      const response = await execute({
        ...rest,
        method,
        path,
        body,
        accept: 'text/csv, application/octet-stream, */*',
      });
      const blob = await response.blob();
      const filename =
        filenameFromDisposition(response.headers.get('Content-Disposition')) ?? fallbackFilename;
      return { blob, filename };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Hand a blob to the browser as a file download. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a tick to start the download before releasing the object URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A fresh idempotency key (UUID). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
