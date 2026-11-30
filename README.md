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

| Script                                          | What it does                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| `npm run dev` / `dev:mock`                      | Dev server against the real API / the in-browser mock API                        |
| `npm run lint` · `typecheck` · `test` · `build` | The four checks CI requires                                                      |
| `npm run test:e2e`                              | Playwright (starts `dev:mock` itself; set `E2E_BASE_URL` to target a real stack) |
| `npm run format`                                | Prettier                                                                         |
| `npm run api:types`                             | Generate `src/types/api.generated.ts` from `../cctv-api/openapi/openapi.yaml`    |

First e2e run on a machine: `npx playwright install chromium`.

## Configuration

| Variable            | Default                        | Notes                                               |
| ------------------- | ------------------------------ | --------------------------------------------------- |
| `VITE_API_BASE_URL` | `http://localhost:4000/api/v1` | Base URL of `cctv-api`                              |
| `VITE_APP_NAME`     | `CCTV Admin Panel`             | Shown in the shell and tab titles                   |
| `VITE_ENABLE_MOCKS` | `false`                        | Development only; compiled out of production builds |

`VITE_*` values are embedded in the public bundle — never put secrets in them. Only
`.env.example` is committed.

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
  types/api.ts    every contract type (hand-written from cctv-api/docs/API-CONTRACT.md)
  mocks/          MSW handlers + in-memory db (dev and tests only)
  test/           test setup and render helpers
tests/e2e/        Playwright specs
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
