import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { toast } from '@/components/ui/toast';
import { resetDb } from '@/mocks/db/store';
import { server } from '@/mocks/server';
import { api } from '@/services/api';
import { installTestClock } from './clock';

// Pin the clock before any test module is evaluated (see ./clock.ts), and again before every
// test: a test may have moved it or switched to fully faked timers.
installTestClock();
beforeEach(() => installTestClock());

// Feature routes are lazy-loaded; the first render of a route in a cold worker can take a
// while (longer still on a busy machine), so give `findBy*` / `waitFor` far more than the 1 s
// default. A passing assertion returns as soon as it holds, so this costs nothing.
configure({ asyncUtilTimeout: 20_000 });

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
  vi.useRealTimers();
});

afterAll(() => server.close());
