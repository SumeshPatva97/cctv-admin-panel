import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Navigate, Outlet, type RouteObject } from 'react-router';
import { AppShell } from '@/components/layout/AppShell';
import { PageLoader } from '@/components/ui/feedback';
import { RequireAuth, RequirePermission } from '@/state/auth/guards';
import { useCurrentUser } from '@/state/auth/hooks';
import type { PermissionKey } from '@/types/api';
import { ADMIN_NAV, EMPLOYEE_NAV, type NavItem } from './navigation';
import { ForbiddenPage } from './pages/ForbiddenPage';
import { HomeRedirect } from './pages/HomeRedirect';
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';

/**
 * Central route table. Every feature is registered here once, lazy-loaded, and guarded with
 * the same permissions as its navigation entry.
 *
 * Each feature is mounted at `<path>/*` and owns everything below it: its `index.tsx`
 * default-exports one component which may render nested `<Routes>` for sub-pages
 * (see `src/features/employees/index.tsx`). Adding screens to a feature therefore never
 * requires editing this file.
 */
type FeatureModule = { default: ComponentType };

const FEATURE_LOADERS: Record<string, () => Promise<FeatureModule>> = {
  // Admin section
  dashboard: () => import('@/features/dashboard'),
  employees: () => import('@/features/employees'),
  departments: () => import('@/features/departments'),
  attendance: () => import('@/features/attendance'),
  'work-hours': () => import('@/features/work-hours'),
  shifts: () => import('@/features/shifts'),
  cameras: () => import('@/features/cameras'),
  'live-monitoring': () => import('@/features/live-monitoring'),
  reports: () => import('@/features/reports'),
  'users-roles': () => import('@/features/users-roles'),
  audit: () => import('@/features/audit'),
  settings: () => import('@/features/settings'),
  // Employee self-service section
  'me-overview': () => import('@/features/self-service/overview'),
  'me-attendance': () => import('@/features/self-service/my-attendance'),
  'me-working-hours': () => import('@/features/self-service/working-hours'),
  'me-corrections': () => import('@/features/self-service/corrections'),
  'me-profile': () => import('@/features/self-service/profile'),
};

function lazyPage(load: () => Promise<FeatureModule>) {
  const Page = lazy(load);
  return (
    <Suspense fallback={<PageLoader label="Loading page" />}>
      <Page />
    </Suspense>
  );
}

/** Self-service pages need a linked employee record in addition to the permission. */
function RequireEmployee({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  return user.employee ? children : <ForbiddenPage />;
}

function featureRoute(item: NavItem): RouteObject {
  const load = FEATURE_LOADERS[item.id];
  if (!load) throw new Error(`No feature module registered for navigation item "${item.id}"`);
  const page = lazyPage(load);
  return {
    path: `${item.to.replace(/^\//, '')}/*`,
    element: (
      <RequirePermission anyOf={item.anyOf as readonly PermissionKey[]}>
        {item.requiresEmployee ? <RequireEmployee>{page}</RequireEmployee> : page}
      </RequirePermission>
    ),
  };
}

const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [{ path: 'dev/components', element: lazyPage(() => import('@/features/dev/ComponentsPage')) }]
  : [];

export const appRoutes: RouteObject[] = [
  {
    // Top-level boundary: errors in the shell itself or on the public pages.
    errorElement: <RouteErrorPage fullScreen />,
    children: [
      { path: 'login', element: lazyPage(() => import('@/features/auth')) },
      {
        element: (
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        ),
        children: [
          {
            // Page-level boundary: a failing screen keeps the shell and navigation usable.
            element: <Outlet />,
            errorElement: <RouteErrorPage />,
            children: [
              { index: true, element: <HomeRedirect /> },
              ...ADMIN_NAV.map(featureRoute),
              { path: 'me', element: <Navigate to="/me/overview" replace /> },
              ...EMPLOYEE_NAV.map(featureRoute),
              { path: 'account', element: <Navigate to="/account/security" replace /> },
              { path: 'account/security', element: lazyPage(() => import('@/features/account')) },
              ...devRoutes,
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
