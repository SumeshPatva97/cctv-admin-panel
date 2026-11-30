import { onDbReset } from './db/store';

/**
 * Stand-in for the API's cookie session. A real browser cannot see HttpOnly cookies and MSW
 * cannot set them, so the mock keeps "who is signed in" here. In the browser it is mirrored
 * to `sessionStorage` so a page reload keeps you signed in during mock development.
 */
const STORAGE_KEY = 'cctv-mock-session';

interface SessionState {
  userId: string | null;
  /** Simulates an expired access cookie: the next request gets 401 UNAUTHENTICATED. */
  accessExpired: boolean;
  /** Simulates a revoked session: refresh fails and requests get 401 SESSION_REVOKED. */
  revoked: boolean;
}

function load(): SessionState {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    if (raw)
      return {
        userId: (JSON.parse(raw) as { userId: string | null }).userId,
        accessExpired: false,
        revoked: false,
      };
  } catch {
    /* storage unavailable */
  }
  return { userId: null, accessExpired: false, revoked: false };
}

let state: SessionState = load();
let csrfToken: string | null = null;
let csrfCounter = 0;
const loginFailures = new Map<string, { count: number; lockedUntil: number }>();
const mfaChallenges = new Map<string, string>();

function persist() {
  try {
    if (state.userId)
      globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify({ userId: state.userId }));
    else globalThis.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export const mockSession = {
  get userId() {
    return state.userId;
  },
  get accessExpired() {
    return state.accessExpired;
  },
  get revoked() {
    return state.revoked;
  },
  signIn(userId: string) {
    state = { userId, accessExpired: false, revoked: false };
    persist();
  },
  signOut() {
    state = { userId: null, accessExpired: false, revoked: false };
    persist();
  },
  /** Next authenticated request answers 401 UNAUTHENTICATED until `/auth/refresh` succeeds. */
  expireAccess() {
    state.accessExpired = true;
  },
  renewAccess() {
    state.accessExpired = false;
  },
  /** The session is gone for good (refresh fails, requests answer SESSION_REVOKED). */
  revoke() {
    state.revoked = true;
  },

  issueCsrfToken(): string {
    csrfToken = `mock-csrf-${++csrfCounter}-${Math.random().toString(36).slice(2, 10)}`;
    return csrfToken;
  },
  isValidCsrf(token: string | null): boolean {
    return csrfToken !== null && token === csrfToken;
  },
  /** Invalidate the current CSRF token (to exercise the client's re-fetch-and-retry). */
  rotateCsrfToken() {
    csrfToken = `mock-csrf-rotated-${++csrfCounter}`;
  },

  loginFailures,
  mfaChallenges,
};

onDbReset(() => {
  state = { userId: null, accessExpired: false, revoked: false };
  csrfToken = null;
  loginFailures.clear();
  mfaChallenges.clear();
  persist();
});
