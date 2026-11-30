/**
 * Public runtime configuration. Everything here is embedded in the browser bundle,
 * so it must never contain secrets.
 */
const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export const env = {
  apiBaseUrl: trimTrailingSlash(import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL),
  appName: import.meta.env.VITE_APP_NAME || 'CCTV Admin Panel',
  /**
   * Mocks can only ever be on in a development build: `import.meta.env.DEV` is replaced with
   * `false` at production build time, which removes the mock branch (and MSW) from the bundle.
   */
  mocksEnabled: import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCKS === 'true',
} as const;

/** Origin (scheme + host + port) of the API; used for the Socket.IO connection. */
export function apiOrigin(): string {
  try {
    return new URL(env.apiBaseUrl, window.location.origin).origin;
  } catch {
    return window.location.origin;
  }
}
