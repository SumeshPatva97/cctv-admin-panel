import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { toast } from '@/components/ui/toast';
import { resetDb } from '@/mocks/db/store';
import { server } from '@/mocks/server';
import { api } from '@/services/api';

// Feature routes are lazy-loaded; the first render of a route in a cold worker can take a
// while, so give `findBy*` / `waitFor` more than the 1 s default.
configure({ asyncUtilTimeout: 5000 });

/* ---- jsdom gaps used by Radix UI (Select, Dialog, Tooltip) ---- */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

/* ---- Mock API ---- */
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetDb();
  api.resetCsrfToken();
  api.setHandlers({});
  toast.clear();
  window.history.replaceState(null, '', '/');
});

afterAll(() => server.close());
