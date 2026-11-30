import { setupWorker } from 'msw/browser';
import { env } from '@/lib/env';
import { handlers } from './handlers';

/**
 * Development-only: serve the API from the browser with MSW. Loaded through a dynamic
 * import guarded by `import.meta.env.DEV` (see `src/main.tsx`), so none of this — MSW,
 * handlers, seed data — exists in a production bundle.
 */
export async function startMockWorker(): Promise<void> {
  const worker = setupWorker(...handlers);
  await worker.start({
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
    onUnhandledRequest(request, print) {
      // Only API calls must be mocked; let the dev server serve modules and assets.
      if (request.url.startsWith(env.apiBaseUrl)) print.warning();
    },
  });
  console.info(
    `%c[mocks] API mocked in the browser (${handlers.length} handlers). Data is in-memory and resets on reload.`,
    'color:#3554A5',
  );
}
