import { describe, expect, it } from 'vitest';
import { loginPathWithReturn, safeReturnTo } from './guards';

/**
 * Independent security review (cctv-api/docs/ops/SECURITY-REVIEW.md) — open redirect through
 * the post-login `returnTo` parameter.
 *
 * `finding(...)` tests assert the SECURE behaviour and are skipped by default; run them with
 * SECURITY_FINDINGS=1 to see them fail against the current source.
 */
// The browser tsconfig has no Node typings, hence the structural access to process.env.
const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const finding = nodeEnv?.SECURITY_FINDINGS === '1' ? it : it.skip;

const APP_ORIGIN = 'https://app.example.com';

/** Where a browser would end up if `target` were used as a URL on the application's origin. */
const originOf = (target: string) => new URL(target, APP_ORIGIN).origin;

describe('safeReturnTo — post-login return target', () => {
  it.each([
    'https://evil.example/steal',
    'http://evil.example',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '/\\/evil.example',
    '\\\\evil.example',
    '\\/evil.example',
    'evil.example',
    'javascript:alert(document.domain)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    ' /employees',
    '',
    '/login',
    '/login?returnTo=%2Flogin',
  ])('rejects %j', (value) => {
    expect(safeReturnTo(value)).toBeNull();
  });

  it('rejects null and undefined', () => {
    expect(safeReturnTo(null)).toBeNull();
    expect(safeReturnTo(undefined)).toBeNull();
  });

  it.each([
    '/employees?status=ACTIVE',
    '/attendance/2026-12-22#corrections',
    '/cameras/5d4c0c7e-0c53-4a51-9d0f-3c7c2f0a1b11',
    // Percent-encoded slashes stay a path on our own origin.
    '/%2F%2Fevil.example',
    '/%5Cevil.example',
    '/redirect?to=https://evil.example',
    '/@evil.example',
  ])('accepts %j, which resolves to the application itself', (value) => {
    expect(safeReturnTo(value)).toBe(value);
    expect(originOf(value)).toBe(APP_ORIGIN);
  });

  it('round-trips through the login URL without becoming another parameter', () => {
    const login = loginPathWithReturn('/employees', '?status=ACTIVE&returnTo=//evil.example', '#x');
    const url = new URL(login, APP_ORIGIN);
    expect(url.pathname).toBe('/login');
    expect([...url.searchParams.keys()]).toEqual(['returnTo']);
    expect(safeReturnTo(url.searchParams.get('returnTo'))).toBe(
      '/employees?status=ACTIVE&returnTo=//evil.example#x',
    );
    expect(loginPathWithReturn('/')).toBe('/login');
    expect(loginPathWithReturn('/login', '?returnTo=%2Fx')).toBe('/login');
  });

  finding('C-06 rejects targets that only look like a path until the URL parser strips tab/CR/LF', () => {
    // The WHATWG URL parser removes ASCII tab and newline characters before parsing, so
    // "/<TAB>/evil.example" IS "//evil.example" to the browser. `?returnTo=%2F%09%2Fevil.example`
    // delivers exactly that string to safeReturnTo().
    const payloads = [
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\t\\evil.example',
      '/\r\n\\/evil.example',
      '/\t\t//evil.example/login',
    ];
    for (const payload of payloads) {
      expect(originOf(payload), 'payload must be a cross-origin URL for this test to mean anything').not.toBe(
        APP_ORIGIN,
      );
      const result = safeReturnTo(payload);
      expect(
        result === null || originOf(result) === APP_ORIGIN,
        `safeReturnTo(${JSON.stringify(payload)}) returned ${JSON.stringify(result)}, which a browser resolves to ${originOf(payload)}`,
      ).toBe(true);
    }
  });
});
