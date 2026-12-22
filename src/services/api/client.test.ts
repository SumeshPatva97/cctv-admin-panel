import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { createApiClient } from './client';
import { ApiError, getErrorMessage } from './errors';

const BASE = 'http://api.test/api/v1';
const url = (path: string) => `${BASE}${path}`;

function errorBody(code: string, message = code, details?: unknown[]) {
  return { error: { code, message, requestId: 'req_test1', ...(details ? { details } : {}) } };
}

/** A CSRF endpoint that hands out csrf-1, csrf-2, … and counts calls. */
function csrfEndpoint() {
  const state = { calls: 0 };
  server.use(
    http.get(url('/auth/csrf'), () => {
      state.calls += 1;
      return HttpResponse.json({ data: { csrfToken: `csrf-${state.calls}` } });
    }),
  );
  return state;
}

function newClient() {
  return createApiClient({ baseUrl: BASE });
}

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('Expected the request to fail');
}

describe('api client — envelopes', () => {
  it('unwraps { data } for single resources and sends cookies', async () => {
    let credentials: RequestCredentials | undefined;
    server.use(
      http.get(url('/things/1'), ({ request }) => {
        credentials = request.credentials;
        return HttpResponse.json({ data: { id: '1', name: 'Thing' } });
      }),
    );
    await expect(newClient().get('/things/1')).resolves.toEqual({ id: '1', name: 'Thing' });
    expect(credentials).toBe('include');
  });

  it('returns { data, meta } for lists and serialises query params, skipping empty values', async () => {
    let search = '';
    server.use(
      http.get(url('/things'), ({ request }) => {
        search = new URL(request.url).search;
        return HttpResponse.json({
          data: [{ id: '1' }],
          meta: { page: 2, pageSize: 10, total: 11, totalPages: 2 },
        });
      }),
    );
    const result = await newClient().list<{ id: string }>('/things', {
      query: { page: 2, pageSize: 10, q: '', status: undefined, sort: 'name:asc', flagged: false },
    });
    expect(result.data).toEqual([{ id: '1' }]);
    expect(result.meta.totalPages).toBe(2);
    expect(search).toBe('?page=2&pageSize=10&sort=name%3Aasc&flagged=false');
  });

  it('resolves undefined for 204 No Content', async () => {
    csrfEndpoint();
    server.use(http.post(url('/auth/logout'), () => new HttpResponse(null, { status: 204 })));
    await expect(newClient().post('/auth/logout')).resolves.toBeUndefined();
  });
});

describe('api client — CSRF', () => {
  it('sends X-CSRF-Token on mutations only, fetching the token once', async () => {
    const csrf = csrfEndpoint();
    const seen: (string | null)[] = [];
    server.use(
      http.get(url('/things'), ({ request }) => {
        seen.push(request.headers.get('X-CSRF-Token'));
        return HttpResponse.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
      }),
      http.post(url('/things'), ({ request }) => {
        seen.push(request.headers.get('X-CSRF-Token'));
        return HttpResponse.json({ data: { ok: true } }, { status: 201 });
      }),
    );
    const client = newClient();
    await client.list('/things');
    // Concurrent mutations share one token request (single-flight).
    await Promise.all([
      client.post('/things', { a: 1 }),
      client.post('/things', { a: 2 }),
      client.post('/things', { a: 3 }),
    ]);
    expect(seen).toEqual([null, 'csrf-1', 'csrf-1', 'csrf-1']);
    expect(csrf.calls).toBe(1);
  });

  it('re-fetches the token once on CSRF_FAILED and retries the request', async () => {
    const csrf = csrfEndpoint();
    const tokens: (string | null)[] = [];
    server.use(
      http.patch(url('/things/1'), ({ request }) => {
        const token = request.headers.get('X-CSRF-Token');
        tokens.push(token);
        if (token !== 'csrf-2') return HttpResponse.json(errorBody('CSRF_FAILED'), { status: 403 });
        return HttpResponse.json({ data: { id: '1' } });
      }),
    );
    await expect(newClient().patch('/things/1', { name: 'x' })).resolves.toEqual({ id: '1' });
    expect(tokens).toEqual(['csrf-1', 'csrf-2']);
    expect(csrf.calls).toBe(2);
  });

  it('gives up after one CSRF retry', async () => {
    const csrf = csrfEndpoint();
    let attempts = 0;
    server.use(
      http.delete(url('/things/1'), () => {
        attempts += 1;
        return HttpResponse.json(errorBody('CSRF_FAILED', 'Bad CSRF token'), { status: 403 });
      }),
    );
    const error = await caught(newClient().delete('/things/1'));
    expect(error.code).toBe('CSRF_FAILED');
    expect(attempts).toBe(2);
    expect(csrf.calls).toBe(2);
  });
});

describe('api client — session refresh', () => {
  it('refreshes once for concurrent 401s (single-flight) and retries each request', async () => {
    csrfEndpoint();
    let authorised = false;
    let refreshCalls = 0;
    const hits: Record<string, number> = {};
    const guarded = (path: string) =>
      http.get(url(path), () => {
        hits[path] = (hits[path] ?? 0) + 1;
        return authorised
          ? HttpResponse.json({ data: { path } })
          : HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 });
      });
    server.use(
      guarded('/a'),
      guarded('/b'),
      guarded('/c'),
      http.post(url('/auth/refresh'), async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        authorised = true;
        return HttpResponse.json({ data: { user: { id: 'u1' } } });
      }),
    );
    const onSessionEnded = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded });

    const results = await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);

    expect(results).toEqual([{ path: '/a' }, { path: '/b' }, { path: '/c' }]);
    expect(refreshCalls).toBe(1);
    expect(hits).toEqual({ '/a': 2, '/b': 2, '/c': 2 });
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('retries only once: a second 401 after a successful refresh ends the session', async () => {
    csrfEndpoint();
    let hits = 0;
    let refreshCalls = 0;
    server.use(
      http.get(url('/a'), () => {
        hits += 1;
        return HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 });
      }),
      http.post(url('/auth/refresh'), () => {
        refreshCalls += 1;
        return HttpResponse.json({ data: { user: { id: 'u1' } } });
      }),
    );
    const onSessionEnded = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded });

    const error = await caught(client.get('/a'));
    expect(error.code).toBe('UNAUTHENTICATED');
    expect(hits).toBe(2);
    expect(refreshCalls).toBe(1);
    expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith('expired');
  });

  it('reports the session as expired when the refresh itself is rejected', async () => {
    csrfEndpoint();
    server.use(
      http.get(url('/a'), () => HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 })),
      http.post(url('/auth/refresh'), () => HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 })),
    );
    const onSessionEnded = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded });

    const error = await caught(client.get('/a'));
    expect(error.status).toBe(401);
    expect(onSessionEnded).toHaveBeenCalledWith('expired');
  });

  it('does not refresh on SESSION_REVOKED; it reports the session as revoked', async () => {
    csrfEndpoint();
    let refreshCalls = 0;
    server.use(
      http.get(url('/a'), () => HttpResponse.json(errorBody('SESSION_REVOKED'), { status: 401 })),
      http.post(url('/auth/refresh'), () => {
        refreshCalls += 1;
        return HttpResponse.json({ data: {} });
      }),
    );
    const onSessionEnded = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded });

    const error = await caught(client.get('/a'));
    expect(error.code).toBe('SESSION_REVOKED');
    expect(refreshCalls).toBe(0);
    expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith('revoked');
  });

  it('does not log the user out when the refresh fails for a non-auth reason', async () => {
    csrfEndpoint();
    server.use(
      http.get(url('/a'), () => HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 })),
      http.post(url('/auth/refresh'), () => HttpResponse.json(errorBody('INTERNAL_ERROR'), { status: 500 })),
    );
    const onSessionEnded = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded });

    const error = await caught(client.get('/a'));
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('reports 403 FORBIDDEN so the app can reload the permissions, without ending the session', async () => {
    server.use(
      http.get(url('/a'), () => HttpResponse.json(errorBody('FORBIDDEN'), { status: 403 })),
      http.get(url('/b'), () => HttpResponse.json(errorBody('PASSWORD_CHANGE_REQUIRED'), { status: 403 })),
    );
    const onSessionEnded = vi.fn();
    const onPermissionDenied = vi.fn();
    const client = newClient();
    client.setHandlers({ onSessionEnded, onPermissionDenied });

    expect((await caught(client.get('/a'))).code).toBe('FORBIDDEN');
    expect(onPermissionDenied).toHaveBeenCalledTimes(1);
    // Other 403s have their own meaning, and the reload itself opts out.
    await caught(client.get('/b'));
    await caught(client.get('/a', { skipAuthRefresh: true }));
    expect(onPermissionDenied).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('never tries to refresh for INVALID_CREDENTIALS or when skipAuthRefresh is set', async () => {
    csrfEndpoint();
    let refreshCalls = 0;
    server.use(
      http.post(url('/auth/login'), () =>
        HttpResponse.json(errorBody('INVALID_CREDENTIALS'), { status: 401 }),
      ),
      http.get(url('/auth/me'), () => HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 })),
      http.post(url('/auth/refresh'), () => {
        refreshCalls += 1;
        return HttpResponse.json({ data: {} });
      }),
    );
    const client = newClient();
    expect((await caught(client.post('/auth/login', { email: 'a@b.c', password: 'x' }))).code).toBe(
      'INVALID_CREDENTIALS',
    );
    expect((await caught(client.get('/auth/me', { skipAuthRefresh: true }))).code).toBe('UNAUTHENTICATED');
    expect(refreshCalls).toBe(0);
  });

  it('keeps the same Idempotency-Key when a request is retried after a refresh', async () => {
    csrfEndpoint();
    const keys: (string | null)[] = [];
    let authorised = false;
    server.use(
      http.post(url('/attendance/check-in'), ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return authorised
          ? HttpResponse.json({ data: { state: 'WORKING' } }, { status: 201 })
          : HttpResponse.json(errorBody('UNAUTHENTICATED'), { status: 401 });
      }),
      http.post(url('/auth/refresh'), () => {
        authorised = true;
        return HttpResponse.json({ data: { user: {} } });
      }),
    );
    const result = await newClient().post('/attendance/check-in', {}, { idempotencyKey: 'key-12345678' });
    expect(result).toEqual({ state: 'WORKING' });
    expect(keys).toEqual(['key-12345678', 'key-12345678']);
  });
});

describe('api client — error mapping', () => {
  it('maps a contract error to ApiError with code, status, details and requestId', async () => {
    csrfEndpoint();
    server.use(
      http.post(url('/employees'), () =>
        HttpResponse.json(
          errorBody('VALIDATION_ERROR', 'Request validation failed', [
            { path: 'email', message: 'Invalid email' },
            { path: 'employeeCode', message: 'Required' },
          ]),
          { status: 400 },
        ),
      ),
    );
    const error = await caught(newClient().post('/employees', {}));
    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
      message: 'Request validation failed',
      requestId: 'req_test1',
    });
    expect(error.is('VALIDATION_ERROR')).toBe(true);
    expect(error.fieldErrors()).toEqual({ email: 'Invalid email', employeeCode: 'Required' });
  });

  it('puts the explanation of a uniqueness conflict on the field, and keeps specific details', () => {
    const conflict = (message: string, details: { path: string; message: string }[]) =>
      new ApiError({ code: 'CONFLICT', status: 409, message, details, requestId: null });

    // As the API answers a taken name: the sentence is in `message`, the detail is generic.
    expect(
      conflict('A department with this name already exists', [
        { path: 'name', message: 'Must be unique' },
      ]).fieldErrors(),
    ).toEqual({ name: 'A department with this name already exists' });
    // A detail that says more than the message stays.
    expect(
      conflict('The assignment overlaps another shift assignment of this employee', [
        { path: 'effectiveFrom', message: 'Overlaps an existing assignment' },
      ]).fieldErrors(),
    ).toEqual({ effectiveFrom: 'Overlaps an existing assignment' });
  });

  it('exposes retryAfterSeconds from lockout details and from the Retry-After header', async () => {
    csrfEndpoint();
    server.use(
      http.post(url('/auth/login'), () =>
        HttpResponse.json(errorBody('ACCOUNT_LOCKED', 'Locked', [{ retryAfterSeconds: 900 }]), {
          status: 423,
        }),
      ),
      http.get(url('/limited'), () =>
        HttpResponse.json(errorBody('RATE_LIMITED', 'Slow down'), {
          status: 429,
          headers: { 'Retry-After': '30' },
        }),
      ),
    );
    const client = newClient();
    expect((await caught(client.post('/auth/login', {}))).retryAfterSeconds).toBe(900);
    const limited = await caught(client.get('/limited'));
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 30 });
  });

  it('handles non-contract error bodies and falls back to the X-Request-Id header', async () => {
    server.use(
      http.get(
        url('/broken'),
        () =>
          new HttpResponse('<html>Bad gateway</html>', {
            status: 502,
            headers: { 'X-Request-Id': 'req_hdr' },
          }),
      ),
    );
    const error = await caught(newClient().get('/broken'));
    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', status: 502, requestId: 'req_hdr' });
    // 5xx never surfaces server text to the user.
    expect(getErrorMessage(error)).toBe('The server ran into a problem. Please try again.');
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    server.use(http.get(url('/offline'), () => HttpResponse.error()));
    const error = await caught(newClient().get('/offline'));
    expect(error).toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('notifies when the API restricts the account', async () => {
    server.use(
      http.get(url('/employees'), () =>
        HttpResponse.json(errorBody('PASSWORD_CHANGE_REQUIRED'), { status: 403 }),
      ),
    );
    const onAccessRestricted = vi.fn();
    const client = newClient();
    client.setHandlers({ onAccessRestricted });
    await caught(client.get('/employees'));
    expect(onAccessRestricted).toHaveBeenCalledWith('PASSWORD_CHANGE_REQUIRED');
  });
});

describe('api client — downloads', () => {
  it('returns the blob and the filename from Content-Disposition', async () => {
    csrfEndpoint();
    let received: unknown;
    server.use(
      http.post(url('/reports/exports'), async ({ request }) => {
        received = await request.json();
        return new HttpResponse('﻿date,employee\n2026-11-30,EMP-0001\n', {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="attendance-2026-11.csv"',
          },
        });
      }),
    );
    const body = { report: 'attendance', filters: { from: '2026-11-01', to: '2026-11-30' } };
    const { blob, filename } = await newClient().download('/reports/exports', { method: 'POST', body });
    expect(received).toEqual(body);
    expect(filename).toBe('attendance-2026-11.csv');
    expect(await blob.text()).toContain('EMP-0001');
  });

  it('still throws contract errors for failed downloads', async () => {
    csrfEndpoint();
    server.use(
      http.post(url('/reports/exports'), () =>
        HttpResponse.json(errorBody('UNPROCESSABLE', 'Export too large'), { status: 422 }),
      ),
    );
    const error = await caught(newClient().download('/reports/exports', { method: 'POST', body: {} }));
    expect(error).toMatchObject({ code: 'UNPROCESSABLE', message: 'Export too large' });
  });
});
