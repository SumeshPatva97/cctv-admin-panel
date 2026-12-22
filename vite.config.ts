import { rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * `public/mockServiceWorker.js` is only needed by the development mock mode. Vite copies
 * everything in `public/` into the build output, so remove it from production bundles.
 */
function stripMockServiceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'strip-mock-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await rm(path.join(outDir, 'mockServiceWorker.js'), { force: true });
    },
  };
}

/**
 * Optional same-origin development setup. With `VITE_DEV_PROXY_TARGET=http://localhost:4000` and
 * `VITE_API_BASE_URL=/api/v1` the dev server forwards the API and its Socket.IO endpoint, so the
 * browser only ever talks to http://localhost:5173 and the session cookies are first-party
 * whatever the browser's cookie rules are. Without it the app calls the absolute
 * `VITE_API_BASE_URL` directly (cross-origin, CORS with credentials) — see the README.
 */
function devProxy(target: string | undefined) {
  if (!target) return undefined;
  return {
    '/api': { target, changeOrigin: false },
    '/socket.io': { target, changeOrigin: false, ws: true },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), stripMockServiceWorker()],
  resolve: {
    alias: { '@': path.resolve(root, 'src') },
  },
  // A second dev server of the same checkout (the e2e suites start their own next to a
  // developer's `npm run dev`) gets its own dependency cache, so the two never rewrite each
  // other's pre-bundled dependencies.
  cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
  server: {
    port: 5173,
    strictPort: true,
    proxy: devProxy(
      process.env.VITE_DEV_PROXY_TARGET || loadEnv(mode, root, 'VITE_').VITE_DEV_PROXY_TARGET || undefined,
    ),
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rolldownOptions: {
      output: {
        // Stable vendor chunks: application releases do not invalidate the cached framework code.
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-ui',
              test: /node_modules[\\/](@radix-ui|@floating-ui|lucide-react|react-remove-scroll|react-remove-scroll-bar|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-data',
              test: /node_modules[\\/](@tanstack|date-fns|date-fns-tz)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // tests/unit: checks of the repository itself (they use Node APIs, unlike the app's tests).
    include: ['src/**/*.test.{ts,tsx}', 'tests/unit/**/*.test.ts'],
    css: false,
    // Every test file gets its own jsdom and its own copy of the application (about 300 MB
    // each). One worker per core exhausts the memory of an ordinary laptop — 16 workers on 8 GB
    // ran half as fast and timed out at random — so the pool is capped. The timeouts are far
    // above what a test needs (the slowest takes under 10 s alone) so that a machine that is
    // busy with other work slows the suite down instead of failing it.
    maxWorkers: Math.max(1, Math.min(4, availableParallelism() - 1)),
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      VITE_API_BASE_URL: 'http://localhost:4000/api/v1',
      VITE_APP_NAME: 'CCTV Admin Panel',
      VITE_ENABLE_MOCKS: 'false',
      // The instant every test starts at; see src/test/clock.ts.
      VITE_TEST_NOW: process.env.TEST_NOW ?? '',
    },
  },
}));
