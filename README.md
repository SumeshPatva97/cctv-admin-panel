# cctv-admin-panel

The single role-based web application of the CCTV operations + workforce attendance CRM.
Administrators, managers, security operators, auditors and employees all use this app; the
API (`cctv-api`) enforces permissions and the UI only adapts to them.

React 19 · Vite · TypeScript (strict) · React Router 7 · TanStack Query 5 · Tailwind CSS 4 ·
Radix UI · react-hook-form + zod · Recharts · MSW 2 · Vitest + Testing Library · Playwright.

## Quick start

```bash
npm ci
cp .env.example .env        # optional; defaults work for local development
npm run dev:mock            # http://localhost:5173 with the API mocked in the browser
# or, with cctv-api running on http://localhost:4000:
npm run dev
```

Mock mode accepts the seed logins from the API contract (`superadmin@`, `admin@`, `manager@`,
`operator@`, `employee@`, `auditor@demo.local`, password `ChangeMe!12345`) plus two mock-only
accounts: `mfa@demo.local` (MFA code `123456`) and `newhire@demo.local` (must change
password). Mock data lives in memory and resets on reload; the mock session survives reloads.

| Script                                          | What it does                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `npm run dev` / `dev:mock`                      | Dev server against the real API / the in-browser mock API                     |
| `npm run lint` · `typecheck` · `test` · `build` | The four checks CI requires                                                   |
| `npm run test:e2e`                              | Playwright smoke test on the mock API (starts `dev:mock` itself)              |
| `npm run test:e2e:real`                         | Playwright on the real stack: resets its own database, starts the API and web |
| `npm run format`                                | Prettier                                                                      |
| `npm run api:types`                             | Generate `src/types/api.generated.ts` from `../cctv-api/openapi/openapi.yaml` |
| `npm run api:types:check`                       | Fail when the generated types are older than the OpenAPI document             |

First e2e run on a machine: `npx playwright install chromium`.

## Configuration

| Variable            | Default                        | Notes                                               |
| ------------------- | ------------------------------ | --------------------------------------------------- |
| `VITE_API_BASE_URL` | `http://localhost:4000/api/v1` | Base URL of `cctv-api`                              |
| `VITE_APP_NAME`     | `CCTV Admin Panel`             | Shown in the shell and tab titles                   |
| `VITE_ENABLE_MOCKS` | `false`                        | Development only; compiled out of production builds |

`VITE_DEV_PROXY_TARGET` (development only, unset by default) is read by the dev server, not by
the app — see the next section.

`VITE_*` values are embedded in the public bundle — never put secrets in them. Only
`.env.example` is committed.

## Running against the real API

Start `cctv-api` (its README: PostgreSQL, `npm run db:migrate`, `npm run db:seed`,
`npm run dev` on port 4000) with `APP_ORIGIN=http://localhost:5173`, then `npm run dev` here
and sign in with a seed login (`admin@demo.local` / `ChangeMe!12345`).

- **Default — two origins.** The app on `http://localhost:5173` calls
  `VITE_API_BASE_URL=http://localhost:4000/api/v1` directly. The API answers with CORS for
  `APP_ORIGIN` and sets its session cookies (`cctv_at`, `cctv_rt`, `cctv_csrf`) with
  `SameSite=Lax`; `localhost:5173` and `localhost:4000` are the same _site_, so the browser
  sends them, also on the Socket.IO handshake. Open the app as `localhost`, not `127.0.0.1` —
  that is another site and the API would refuse its origin. The real-stack e2e suite runs this
  way.
- **Optional — one origin through the dev proxy.** If a browser or a company policy blocks
  those cookies, let Vite forward the API:

  ```bash
  VITE_API_BASE_URL=/api/v1 VITE_DEV_PROXY_TARGET=http://localhost:4000 npm run dev
  ```

  `/api` and `/socket.io` (WebSocket included) are proxied, the browser only talks to
  `http://localhost:5173`, and `APP_ORIGIN` stays the same. The client works with both an
  absolute and a relative base URL; production uses an absolute one (or a reverse proxy).

Every mutation carries the CSRF token (`GET /auth/csrf`, sent back as `X-CSRF-Token`); a
`401` is answered with one silent `POST /auth/refresh` and a retry; `403 FORBIDDEN` makes the
app reload `/auth/me`, because a role edit applies to the user's very next request.

### API types

`src/types/api.generated.ts` is generated from `../cctv-api/openapi/openapi.yaml` and is
never edited by hand; `src/types/api.ts` gives its schemas the names the app uses (thin
aliases, plus the few things the document cannot express). After an API change:

```bash
npm run api:types          # regenerate
npm run typecheck          # every place the contract moved under the app is now an error
npm run api:types:check    # what the unit suite also checks: generated file == OpenAPI document
```

## Structure

```text
src/
  app/            App, global providers
  routes/         route table, navigation config, 403/404/error pages   (central — see below)
  components/     ui/ (design system barrel), forms/, data-display/, layout/
  features/<f>/   one directory per feature: index.tsx (root), pages, api hooks, schemas
  hooks/          useListQuery, useListParams, useApiMutation, useIdempotencyKey, useRealtimeEvent, pickers
  services/       api/ (client), query/ (query client + keys), realtime/ (Socket.IO)
  state/auth/     AuthProvider, hooks, guards
  lib/            env, cn, datetime, chart theme
  types/          api.generated.ts (from the API's OpenAPI document), api.ts (the app's names for it)
  mocks/          MSW handlers + in-memory db (dev and tests only)
  test/           test setup and render helpers
tests/unit/       checks of the repository itself (Node APIs; e.g. generated types are current)
tests/e2e/        Playwright: smoke.spec.ts (mock API), real/ (real API + database)
```

## Working in a feature (parallel-work rules)

Every route and navigation entry already exists. To build a feature you only touch
`src/features/<feature>/`, `src/mocks/handlers/<feature>.ts` and `src/mocks/db/seeds/<feature>.ts`.
**Do not edit** `src/routes/*`, `src/app/*`, `src/components/*` or shared hooks; if something
shared is missing, raise it instead of forking it.

### Replace the placeholder page

`src/features/<feature>/index.tsx` default-exports the feature root. It is mounted at
`<nav path>/*` behind the permission guard, inside the app shell. Render nested routes there:

```tsx
export default function ShiftsFeature() {
  return (
    <Routes>
      <Route index element={<ShiftsListPage />} />
      <Route path=":shiftId" element={<ShiftDetailPage />} />
      <Route path="*" element={<NotFoundPage backTo="/shifts" backLabel="Back to shifts" />} />
    </Routes>
  );
}
```

Feature roots: `attendance`, `work-hours` (`/working-hours`), `shifts`, `cameras`,
`live-monitoring`, `reports`, and `self-service/{overview,my-attendance,working-hours,corrections,profile}`
(`/me/...`). `src/features/employees` is the reference implementation.

### Page skeleton

```tsx
const list = useListQuery<Shift, 'status'>({ keys: qk.shifts, path: '/shifts', filters: ['status'] });
return (
  <>
    <PageHeader
      title="Shifts"
      actions={
        <Can permission="shifts:manage">
          <Button>Add shift</Button>
        </Can>
      }
    />
    <Card>
      <FilterBar label="Filter shifts" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
        <SearchInput label="Search" value={list.params.q} onChange={list.setSearch} />
      </FilterBar>
      <DataTable
        caption="Shifts"
        columns={columns}
        rows={list.rows}
        rowKey={(s) => s.id}
        isLoading={list.isInitialLoading}
        isFetching={list.isRefreshing}
        error={list.query.error}
        onRetry={() => void list.query.refetch()}
        empty={<EmptyState title="No shifts yet" />}
      />
      <Pagination meta={list.meta} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
    </Card>
  </>
);
```

Every screen needs loading, empty, error and permission-denied states and must work on phone,
tablet and desktop. Dates and times always go through `useOrgTime()` (organization timezone).

## Shared kernel

| Need        | Import                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP        | `import { api, ApiError, isApiError, getErrorMessage, downloadFile } from '@/services/api'`                                                           |
| Query keys  | `import { qk } from '@/services/query/queryKeys'`                                                                                                     |
| Lists       | `useListQuery`, `useListParams` from `@/hooks/...`                                                                                                    |
| Mutations   | `useApiMutation`, `applyServerErrors` from `@/hooks/useApiMutation`                                                                                   |
| Idempotency | `useIdempotencyKey` from `@/hooks/useIdempotencyKey`                                                                                                  |
| Session     | `useAuth`, `useCurrentUser`, `usePermissions`, `useOrgTime`, `Can`, `RequirePermission` from `@/state/auth`                                           |
| Realtime    | `useRealtimeEvent` from `@/hooks/useRealtimeEvent`                                                                                                    |
| UI          | everything from `@/components/ui`                                                                                                                     |
| Pickers     | `useSiteOptions`, `useDepartmentOptions`, `useEmployeeOptions`, `useRoleOptions`, `useShiftOptions`, `useUserOptions` from `@/hooks/usePickerOptions` |

- **API client** — cookies (`credentials: 'include'`), CSRF token on every mutation (re-fetched
  once on `CSRF_FAILED`), `{ data }` / `{ data, meta }` unwrapping, single-flight
  `/auth/refresh` on `401 UNAUTHENTICATED` followed by one retry, return to login on
  `SESSION_REVOKED` or a failed refresh. Errors are always `ApiError`
  (`code`, `status`, `message`, `details`, `requestId`, `retryAfterSeconds`). Feature code must
  not call `fetch` directly (lint rule).
- **Mutations** — `useApiMutation({ mutationFn, successMessage, invalidate, form })` toasts,
  invalidates and maps `VALIDATION_ERROR` / `CONFLICT` `details[]` onto the form's fields; render
  `<FormError>{form.formState.errors.root?.server?.message}</FormError>` for the rest.
- **Idempotent actions** (attendance) — `api.post(path, body, { idempotencyKey: key.current() })`
  and `key.reset()` in `onSuccess`, so a retry of the same click replays instead of duplicating.
- **Realtime** — the contract §9 events already invalidate the matching query keys
  (`REALTIME_INVALIDATIONS` in `src/services/realtime`). Use `useRealtimeEvent` only for extra
  behaviour. No socket is opened in mock mode; `realtime.emitLocal(event, payload)` simulates one.
- **Permissions** — `can('employees:manage')` hides UI; the API still answers 403/404.

## Mock API

- `src/mocks/handlers/<feature>.ts` exporting `handlers` is picked up automatically.
- `src/mocks/db/seeds/<feature>.ts` declares collections with `defineCollection<T>(name, seed)`.
- `src/mocks/http.ts` provides `route({ anyOf, orgWide }, resolver)` (CSRF, session,
  restrictions, permissions, JSON parsing, contract errors), `ok`, `created`, `noContent`,
  `paginate`, `errors.*`, `Validator`; `src/mocks/scope.ts` implements the contract's data scope.

```ts
export const handlers = [
  http.get(
    apiUrl('/cameras'),
    route({ anyOf: ['cameras:read'] }, ({ query }) => paginate(cameras.all(), query)),
  ),
];
```

Mocks cannot be enabled in production: the only import of `src/mocks` is a dynamic import
behind `import.meta.env.DEV`, and the build deletes `mockServiceWorker.js` from `dist/`.

## Tests

```tsx
import { renderApp, renderRoute, signInAs, server, apiUrl, apiErrorResponse } from '@/test';

signInAs('manager'); // seed user, as if already logged in
const { user, router } = renderApp('/employees'); // whole app: real routes, guards, shell
server.use(http.get(apiUrl('/employees'), () => apiErrorResponse(500, 'INTERNAL_ERROR', 'x')));
```

`renderRoute(<Page />, { path, route })` renders one component inside all providers;
`createWrapper()` is for `renderHook`. The mock database, session, CSRF token and toasts are
reset after every test.

**Time.** Tests never read the wall clock: every test starts at a fixed instant
(`src/test/clock.ts`, a working afternoon in the organization timezone) and the mock seeds are
generated relative to it. To prove a change is independent of date and timezone, move both:

```bash
TEST_NOW=2026-12-31T18:29:30Z TZ=UTC npm test            # 23:59:30 on New Year's Eve in Asia/Kolkata
TEST_NOW=2026-11-28T18:31:00Z TZ=Asia/Kolkata npm test   # a Sunday, one minute after local midnight
```

The unit suite starts at most four workers (one jsdom and one copy of the app per test file);
more than that exhausts the memory of an ordinary laptop and shows up as random timeouts.

### End-to-end: mock smoke test

`npm run test:e2e` starts `dev:mock` on port 5173 and walks through the main screens
(`tests/e2e/smoke.spec.ts`). `E2E_TZ` sets the browser timezone and `E2E_NOW` pins the
browser clock (`E2E_TZ=UTC E2E_NOW=2026-12-31T23:59:30Z npm run test:e2e`); set
`E2E_BASE_URL` to test an already running server.

### End-to-end: real stack

`npm run test:e2e:real` (`playwright.real.config.ts`, specs in `tests/e2e/real/`) needs the
`cctv-api` checkout next to this one (`npm ci` done there) and PostgreSQL. It

1. drops and recreates the schema of its **own** database, migrates and seeds it —
   `E2E_DATABASE_URL`, default `postgresql://app:app@localhost:5433/cctv_crm_int`; the script
   refuses any database whose name does not end in `_int` or `_e2e`;
2. starts the API on port 4200 (`E2E_API_PORT`) with generated secrets and
   `APP_ORIGIN=http://localhost:5173` — the API's `.env` is not used or changed;
3. starts this app on port 5173 against it and runs the specs serially in Chromium (desktop,
   plus a phone viewport for the `@mobile` tests). The browser runs in
   `America/Los_Angeles` on purpose: every time on screen must be the organization's.

| Variable            | Effect                                                                        |
| ------------------- | ----------------------------------------------------------------------------- |
| `E2E_REUSE_STACK=1` | Use servers that already run on 4200/5173 (no database reset) — fast reruns   |
| `E2E_WEB_PROXY=1`   | Run the app through the dev proxy (relative base URL) instead of cross-origin |
| `E2E_BROWSER_TZ`    | Browser timezone (default `America/Los_Angeles`)                              |
| `E2E_API_LOG_LEVEL` | Log level of the API under test (default `warn`)                              |

The suite covers sign-in and session handling, navigation and permissions for the six roles,
the employee's working day, team scope and corrections (with realtime updates between two
browsers), administration CRUD, users and roles, reports and CSV exports, the audit log,
settings, and the API's refusals. Each test creates the records it needs under names unique to
the run and only relies on the six seed logins. `tests/e2e/camera-real/` (cameras and live
video) has its own configuration.

## Docker

```bash
docker build -t cctv-admin-panel \
  --build-arg VITE_API_BASE_URL=https://api.example.com/api/v1 .
docker run -p 8080:8080 \
  -e CSP_CONNECT_SRC="https://api.example.com wss://api.example.com https://stream.example.com" \
  cctv-admin-panel
```

Multi-stage build (pinned Node → pinned unprivileged nginx, port 8080). `nginx.conf` is an
envsubst template: SPA fallback, immutable hashed assets, `no-cache` for `index.html`,
security headers and a CSP whose `connect-src` comes from `CSP_CONNECT_SRC` at container start.
`/healthz` is the liveness probe.
