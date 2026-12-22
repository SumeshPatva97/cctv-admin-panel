import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { api } from '@/services/api';
import { isApiError } from '@/services/api/errors';
import type { LoginResponse, Me } from '@/types/api';
import { AuthContext, type AuthContextValue, type AuthState, type LoginResult } from './AuthContext';

/** After a `403 FORBIDDEN`, `me` is reloaded at most this often. */
const ACCESS_RECHECK_MS = 5_000;

/** What decides the menu and the route guards. */
function accessSignature(user: Me): string {
  return [
    [...user.permissions].sort().join(','),
    user.roles
      .map((role) => `${role.id}@${role.siteId ?? ''}`)
      .sort()
      .join(','),
  ].join('|');
}

/**
 * Owns the session: loads `/auth/me` at boot, exposes login/logout, and reacts to the API
 * client reporting that the session ended (failed refresh or `SESSION_REVOKED`).
 * Must be rendered inside `QueryClientProvider`.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const stateRef = useRef(state);
  const [bootAttempt, setBootAttempt] = useState(0);
  const lastAccessCheck = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // React to session loss detected by any request.
  useEffect(() => {
    api.setHandlers({
      onSessionEnded: (reason) => {
        const wasSignedIn = stateRef.current.status === 'authenticated';
        if (stateRef.current.status === 'unauthenticated') return;
        const next: AuthState = { status: 'unauthenticated', reason: wasSignedIn ? reason : null };
        stateRef.current = next;
        setState(next);
        queryClient.clear();
        if (wasSignedIn) {
          toast.info(
            reason === 'revoked'
              ? 'Your session was ended. Sign in again to continue.'
              : 'Your session has expired. Sign in again to continue.',
          );
        }
      },
      onAccessRestricted: () => {
        // The API says the account needs attention; reload `me` so the guards redirect.
        void api
          .get<Me>('/auth/me')
          .then((user) => setState({ status: 'authenticated', user }))
          .catch(() => undefined);
      },
      onPermissionDenied: () => {
        // A role may have been edited since `me` was loaded: the API applies that on the very
        // next request, so reload `me` and let the menu and the route guards catch up.
        const current = stateRef.current;
        const now = Date.now();
        if (current.status !== 'authenticated' || now - lastAccessCheck.current < ACCESS_RECHECK_MS) return;
        lastAccessCheck.current = now;
        void api
          .get<Me>('/auth/me', { skipAuthRefresh: true })
          .then((user) => {
            const latest = stateRef.current;
            if (latest.status !== 'authenticated' || latest.user.id !== user.id) return;
            if (accessSignature(latest.user) === accessSignature(user)) return;
            setState({ status: 'authenticated', user });
            toast.info('Your access has changed. The menu now shows what you can use.');
          })
          .catch(() => undefined);
      },
    });
    return () => api.setHandlers({});
  }, [queryClient]);

  // Boot: fetch the CSRF token (needed by every mutation) and the current user.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Not awaited before /auth/me on purpose: both can run in parallel.
        void api.ensureCsrfToken().catch(() => undefined);
        const user = await api.get<Me>('/auth/me');
        if (!cancelled) setState({ status: 'authenticated', user });
      } catch (error) {
        if (cancelled) return;
        if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          setState((previous) =>
            previous.status === 'unauthenticated' ? previous : { status: 'unauthenticated', reason: null },
          );
        } else {
          setState({ status: 'error', error });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bootAttempt]);

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const result = await api.post<LoginResponse>(
      '/auth/login',
      { email, password },
      { skipAuthRefresh: true },
    );
    if ('mfaRequired' in result) return { kind: 'mfa', challenge: result };
    setState({ status: 'authenticated', user: result.user });
    return { kind: 'authenticated', user: result.user };
  }, []);

  const verifyMfa = useCallback(async (mfaToken: string, code: string): Promise<Me> => {
    const result = await api.post<{ user: Me }>(
      '/auth/mfa/verify',
      { mfaToken, code },
      { skipAuthRefresh: true },
    );
    setState({ status: 'authenticated', user: result.user });
    return result.user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.post('/auth/logout', undefined, { skipAuthRefresh: true });
    } catch {
      // Logging out must always succeed locally, even if the request failed.
    }
    api.resetCsrfToken();
    const next: AuthState = { status: 'unauthenticated', reason: 'logout' };
    stateRef.current = next;
    setState(next);
    queryClient.clear();
  }, [queryClient]);

  const refreshUser = useCallback(async (): Promise<Me | null> => {
    try {
      const user = await api.get<Me>('/auth/me');
      setState({ status: 'authenticated', user });
      return user;
    } catch {
      return null;
    }
  }, []);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setBootAttempt((attempt) => attempt + 1);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      user: state.status === 'authenticated' ? state.user : null,
      login,
      verifyMfa,
      logout,
      refreshUser,
      retry,
    }),
    [state, login, verifyMfa, logout, refreshUser, retry],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
