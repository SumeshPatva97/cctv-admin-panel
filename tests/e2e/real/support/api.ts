import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { API_ORIGIN, SEED_PASSWORD, SEED_USERS, WEB_ORIGIN, type SeedRole } from './env';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface CallOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number } & Record<string, unknown>;
}

/** A non-2xx answer of the API, with the contract's error envelope. */
export class ApiCallError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { path?: string; message?: string }[],
  ) {
    super(`${status} ${code}: ${message}${details.length ? ` ${JSON.stringify(details)}` : ''}`);
  }
}

/**
 * A session with the real API outside the browser — the tests' way to arrange data and to check
 * what the server actually stored. It behaves like the web client: cookies, the CSRF header on
 * every mutation (re-fetched once on `CSRF_FAILED`) and the app's `Origin`.
 */
export class ApiSession {
  private csrf: string | null = null;

  private constructor(readonly context: APIRequestContext) {}

  static async anonymous(): Promise<ApiSession> {
    const context = await request.newContext({
      baseURL: API_ORIGIN,
      extraHTTPHeaders: { Origin: WEB_ORIGIN },
    });
    return new ApiSession(context);
  }

  static async login(email: string, password: string = SEED_PASSWORD): Promise<ApiSession> {
    const session = await ApiSession.anonymous();
    await session.post('/auth/login', { email, password });
    return session;
  }

  static as(role: SeedRole): Promise<ApiSession> {
    return ApiSession.login(SEED_USERS[role]);
  }

  private async csrfToken(force = false): Promise<string> {
    if (force) this.csrf = null;
    if (!this.csrf) {
      const response = await this.context.get('/api/v1/auth/csrf');
      this.csrf = ((await response.json()) as { data: { csrfToken: string } }).data.csrfToken;
    }
    return this.csrf;
  }

  /** The raw response, whatever its status. */
  async raw(method: Method, path: string, options: CallOptions = {}): Promise<APIResponse> {
    const send = async (csrf: string | null) =>
      this.context.fetch(`/api/v1${path}`, {
        method,
        params: Object.fromEntries(
          Object.entries(options.query ?? {}).filter(([, value]) => value !== undefined),
        ) as Record<string, string | number | boolean>,
        headers: { ...(csrf ? { 'X-CSRF-Token': csrf } : {}), ...options.headers },
        data: options.body,
      });
    if (method === 'GET') return send(null);
    const response = await send(await this.csrfToken());
    if (response.status() === 403) {
      const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (body?.error?.code === 'CSRF_FAILED') return send(await this.csrfToken(true));
    }
    return response;
  }

  /** The unwrapped `data` of a successful call; throws {@link ApiCallError} otherwise. */
  async call<T>(method: Method, path: string, options: CallOptions = {}): Promise<T> {
    const body = await this.envelope<{ data: T }>(method, path, options);
    return body?.data as T;
  }

  private async envelope<B>(method: Method, path: string, options: CallOptions): Promise<B | undefined> {
    const response = await this.raw(method, path, options);
    if (!response.ok()) {
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: { path?: string; message?: string }[] };
      } | null;
      throw new ApiCallError(
        response.status(),
        body?.error?.code ?? 'UNKNOWN',
        `${method} ${path}: ${body?.error?.message ?? response.statusText()}`,
        body?.error?.details ?? [],
      );
    }
    if (response.status() === 204) return undefined;
    return (await response.json()) as B;
  }

  get<T>(path: string, query?: CallOptions['query']): Promise<T> {
    return this.call<T>('GET', path, { query });
  }

  /** A list endpoint: `{ data, meta }`. */
  async list<T>(path: string, query?: CallOptions['query']): Promise<Page<T>> {
    return (await this.envelope<Page<T>>('GET', path, { query })) as Page<T>;
  }

  post<T = void>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return this.call<T>('POST', path, { body, headers });
  }

  patch<T = void>(path: string, body?: unknown): Promise<T> {
    return this.call<T>('PATCH', path, { body });
  }

  delete<T = void>(path: string): Promise<T> {
    return this.call<T>('DELETE', path);
  }

  /** Status and error code of a call that is expected to be refused. */
  async refusal(method: Method, path: string, options: CallOptions = {}): Promise<{ status: number; code: string | null }> {
    const response = await this.raw(method, path, options);
    const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
    return { status: response.status(), code: body?.error?.code ?? null };
  }

  async dispose(): Promise<void> {
    await this.context.dispose();
  }
}
