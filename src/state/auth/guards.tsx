import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState, PageLoader } from '@/components/ui/feedback';
import { ForbiddenPage } from '@/routes/pages/ForbiddenPage';
import type { PermissionKey } from '@/types/api';
import { isAccountRestricted, useAuth, usePermissions } from './hooks';

export const ACCOUNT_SECURITY_PATH = '/account/security';
export const LOGIN_PATH = '/login';

/** Any origin works here: only "did the target stay on it?" matters. */
const RETURN_TO_BASE = 'https://return-to.invalid';

/**
 * Only same-origin, absolute-path targets are accepted (no open redirects).
 *
 * The value is judged the way a browser would read it, not the way it looks: the URL parser
 * drops ASCII tab, CR and LF and treats `\` as `/`, so `/<TAB>/evil.example` IS
 * `//evil.example`. Control characters and backslashes never occur in this app's own paths, so
 * they are refused outright, and whatever is left must still resolve to the same origin.
 */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  try {
    if (new URL(value, RETURN_TO_BASE).origin !== RETURN_TO_BASE) return null;
  } catch {
    return null;
  }
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`)) return null;
  return value;
}

export function loginPathWithReturn(pathname: string, search = '', hash = ''): string {
  const target = safeReturnTo(`${pathname}${search}${hash}`);
  return target && target !== '/' ? `${LOGIN_PATH}?returnTo=${encodeURIComponent(target)}` : LOGIN_PATH;
}

/**
 * Layout route for everything behind login.
 * - while the session is loading → spinner
 * - signed out → `/login?returnTo=<where the user was>` (so they come back after re-login)
 * - account restricted (password change / MFA enrolment required) → account security page
 */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { state, retry } = useAuth();
  const location = useLocation();

  if (state.status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <PageLoader label="Loading your session" />
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <ErrorState title="Could not load your session" error={state.error} onRetry={retry} />
      </div>
    );
  }

  if (state.status === 'unauthenticated') {
    const to =
      state.reason === 'logout'
        ? LOGIN_PATH
        : loginPathWithReturn(location.pathname, location.search, location.hash);
    return <Navigate to={to} replace />;
  }

  if (isAccountRestricted(state.user) && location.pathname !== ACCOUNT_SECURITY_PATH) {
    return <Navigate to={ACCOUNT_SECURITY_PATH} replace />;
  }

  return children ?? <Outlet />;
}

export interface RequirePermissionProps {
  /** Access is granted when the user holds at least one of these. */
  anyOf: readonly PermissionKey[];
  children?: ReactNode;
  /** Rendered instead of the default 403 page. */
  fallback?: ReactNode;
}

/**
 * Route guard. Renders a 403 page in place (never redirects, so there are no redirect loops
 * and the URL stays shareable). The API still enforces every permission.
 */
export function RequirePermission({ anyOf, children, fallback }: RequirePermissionProps) {
  const { canAny } = usePermissions();
  if (!canAny(anyOf)) return fallback ?? <ForbiddenPage />;
  return children ?? <Outlet />;
}

export interface CanProps {
  /** A single permission… */
  permission?: PermissionKey;
  /** …or any of several. */
  anyOf?: readonly PermissionKey[];
  children: ReactNode;
  /** Rendered when the user lacks the permission (default: nothing). */
  fallback?: ReactNode;
}

/** Show UI (a button, a column, a section) only to users who hold a permission. */
export function Can({ permission, anyOf, children, fallback = null }: CanProps) {
  const { can, canAny } = usePermissions();
  const allowed = (permission ? can(permission) : true) && (anyOf ? canAny(anyOf) : true);
  return allowed ? children : fallback;
}
