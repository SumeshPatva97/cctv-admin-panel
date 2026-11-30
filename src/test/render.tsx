import type { ReactElement, ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { AppProviders } from '@/app/AppProviders';
import { USER_IDS } from '@/mocks/db/ids';
import { mockSession } from '@/mocks/session';
import { appRoutes } from '@/routes/routes';

/**
 * Test utilities. Every helper renders inside the real providers (query cache, auth,
 * realtime, tooltips, toasts) against the MSW mock API started in `src/test/setup.ts`.
 *
 *   signInAs('admin');
 *   const { user } = renderApp('/employees');          // the whole app at a URL
 *   const { user } = renderRoute(<MyPage />, { path: '/things/:id', route: '/things/1' });
 */
export type SeedUser = keyof typeof USER_IDS;

/** Make the mock API treat requests as coming from a seed user (as if already logged in). */
export function signInAs(user: SeedUser): void {
  mockSession.signIn(USER_IDS[user]);
}

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
}

export interface AppRenderResult extends RenderResult {
  user: UserEvent;
  router: ReturnType<typeof createMemoryRouter>;
  queryClient: QueryClient;
}

function renderRoutes(routes: RouteObject[], route: string): AppRenderResult {
  const queryClient = createTestQueryClient();
  const router = createMemoryRouter(routes, { initialEntries: [route] });
  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...result, user: userEvent.setup(), router, queryClient };
}

/** Render the complete application (real route table, guards and shell) at `route`. */
export function renderApp(route = '/'): AppRenderResult {
  return renderRoutes(appRoutes, route);
}

/**
 * Render one page/component under a route pattern, inside all providers but without the
 * shell or guards. Use `path: '/things/*'` for feature roots that render nested `<Routes>`.
 */
export function renderRoute(
  element: ReactElement,
  options: { path?: string; route?: string; extraRoutes?: RouteObject[] } = {},
): AppRenderResult {
  const { path = '*', route = '/', extraRoutes = [] } = options;
  return renderRoutes([{ path, element }, ...extraRoutes], route);
}

/** Wrapper for `renderHook` when a hook needs the providers and a router. */
export function createWrapper(route = '/') {
  const queryClient = createTestQueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    const router = createMemoryRouter([{ path: '*', element: children }], { initialEntries: [route] });
    return (
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>
    );
  };
}
