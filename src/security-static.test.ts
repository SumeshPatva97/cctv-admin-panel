import { describe, expect, it } from 'vitest';

/**
 * Independent security review (cctv-api/docs/ops/SECURITY-REVIEW.md) — static guards over the
 * application source that ships to browsers. They hold today; they exist so that a future change
 * which adds an HTML sink, a JS-readable credential store or a production import of the mock API
 * fails a test instead of passing review unnoticed.
 */

const sources = import.meta.glob<string>('/src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const isTest = (path: string) => /\.test\.tsx?$/.test(path) || path.startsWith('/src/test/');
const isMock = (path: string) => path.startsWith('/src/mocks/');

/** Everything that can end up in a production bundle. */
const shipped = Object.entries(sources).filter(([path]) => !isTest(path) && !isMock(path));

/** Source with comments removed, so prose about a pattern does not count as using it. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function offenders(pattern: RegExp): string[] {
  return shipped.filter(([, text]) => pattern.test(code(text))).map(([path]) => path);
}

describe('shipped source', () => {
  it('is actually being scanned', () => {
    expect(shipped.length).toBeGreaterThan(100);
    expect(shipped.map(([path]) => path)).toContain('/src/services/api/client.ts');
  });

  it('has no HTML/script injection sinks', () => {
    expect(
      offenders(
        /dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write|\beval\s*\(|new Function\s*\(|srcDoc|createContextualFragment/,
      ),
    ).toEqual([]);
  });

  it('keeps nothing in web storage or JS-written cookies (the session lives in HttpOnly cookies only)', () => {
    expect(offenders(/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie/)).toEqual([]);
  });

  it('never leaves the SPA through a script-built URL', () => {
    // Navigation is react-router only; the single allowed use is the error page's reload().
    const hits = offenders(
      /location\.href\s*=[^=]|location\.(assign|replace)\s*\(|window\.open\s*\(|(window|document|globalThis|self)\.location\s*=[^=]/,
    );
    expect(hits).toEqual([]);
  });

  it('opens no new browsing context without rel="noopener"', () => {
    const hits = shipped
      .filter(([, text]) => /target=["'{]\s*["']?_blank/.test(code(text)) && !/noopener/.test(code(text)))
      .map(([path]) => path);
    expect(hits).toEqual([]);
  });

  it('loads nothing from third-party origins', () => {
    const allowed = /^https?:\/\/(localhost(:\d+)?|www\.w3\.org|[a-z0-9.-]*example\.(com|org|test))(\/|$)/;
    const hits = shipped.flatMap(([path, text]) =>
      (code(text).match(/https?:\/\/[^\s'"`)<>]+/g) ?? [])
        .filter((url) => !allowed.test(url))
        .map((url) => `${path}: ${url}`),
    );
    expect(hits).toEqual([]);
  });

  it('imports the mock API only behind the compile-time DEV flag', () => {
    const importers = shipped
      .filter(([, text]) => /from ['"]@\/mocks\/|import\(['"]@\/mocks\//.test(code(text)))
      .map(([path]) => path)
      .sort();
    expect(importers).toEqual(['/src/features/auth/LoginPage.tsx', '/src/main.tsx']);
    for (const path of importers) {
      const text = code(sources[path] ?? '');
      // No static import of mock code, and every dynamic one sits in an `import.meta.env.DEV &&` branch.
      expect(text).not.toMatch(/from ['"]@\/mocks\//);
      const dynamicImports = text.match(/import\(['"]@\/mocks\/[^'"]+['"]\)/g) ?? [];
      expect(dynamicImports.length).toBeGreaterThan(0);
      for (const call of dynamicImports) {
        const before = text.slice(0, text.indexOf(call));
        const guard = before.lastIndexOf('import.meta.env.DEV &&');
        expect(guard, `${path}: ${call} is not guarded by import.meta.env.DEV`).toBeGreaterThan(-1);
        expect(before.length - guard).toBeLessThan(200);
      }
    }
  });

  it('sends credentials only through the API client, and the media gateway never gets cookies', () => {
    const withCredentials = offenders(/credentials:\s*['"]include['"]/);
    expect(withCredentials).toEqual(['/src/services/api/client.ts']);
    const transport = code(sources['/src/features/live-monitoring/player/whepTransport.ts'] ?? '');
    expect(transport.match(/credentials:\s*'omit'/g)).toHaveLength(2);
    expect(transport).not.toMatch(/credentials:\s*'(include|same-origin)'/);
  });
});
