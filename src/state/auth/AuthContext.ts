import { createContext } from 'react';
import type { LoginMfaChallenge, Me } from '@/types/api';

export type SignedOutReason = 'expired' | 'revoked' | 'logout' | null;

export type AuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; user: Me }
  | { status: 'unauthenticated'; reason: SignedOutReason }
  /** `/auth/me` could not be reached at boot (network/5xx) — offer a retry, do not log out. */
  | { status: 'error'; error: unknown };

export type LoginResult = { kind: 'authenticated'; user: Me } | { kind: 'mfa'; challenge: LoginMfaChallenge };

export interface AuthContextValue {
  state: AuthState;
  /** The signed-in user, or `null`. */
  user: Me | null;
  /** `POST /auth/login`. Resolves with the user, or the MFA challenge to complete with `verifyMfa`. */
  login: (email: string, password: string) => Promise<LoginResult>;
  /** `POST /auth/mfa/verify`. */
  verifyMfa: (mfaToken: string, code: string) => Promise<Me>;
  /** `POST /auth/logout`, then clear all cached server state. */
  logout: () => Promise<void>;
  /** Re-fetch `/auth/me` (after changing password, MFA, organization settings, …). */
  refreshUser: () => Promise<Me | null>;
  /** Retry the boot request after an `error` state. */
  retry: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
