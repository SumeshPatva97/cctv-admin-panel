import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { env } from '@/lib/env';
import '@/styles/index.css';

/**
 * Development-only API mocks. `import.meta.env.DEV` is a compile-time constant: in a
 * production build this whole branch — and with it the dynamic import of MSW, the handlers
 * and the seed data — is removed from the bundle, so mocks cannot be switched on there.
 */
async function enableMocking(): Promise<void> {
  if (import.meta.env.DEV && env.mocksEnabled) {
    const { startMockWorker } = await import('@/mocks/browser');
    await startMockWorker();
  }
}

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root is missing from index.html');

void enableMocking().then(() => {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
