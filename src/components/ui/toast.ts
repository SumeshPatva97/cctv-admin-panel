/**
 * Imperative toast API, usable from anywhere (components, mutation helpers, services):
 *
 *   toast.success('Employee created');
 *   toast.error('Could not save', { description: error.message, requestId: error.requestId });
 *
 * `<Toaster />` (mounted once in the app providers) renders the queue.
 */
export type ToastTone = 'success' | 'error' | 'info';

export interface ToastOptions {
  description?: string;
  /** Shown as "Reference: …" so support can trace a failed request. */
  requestId?: string | null;
  /** Milliseconds before auto-dismiss (errors stay longer by default). */
  duration?: number;
}

export interface ToastItem extends ToastOptions {
  id: number;
  tone: ToastTone;
  title: string;
}

type Listener = () => void;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

function push(tone: ToastTone, title: string, options: ToastOptions = {}): number {
  const id = nextId++;
  // Collapse identical consecutive toasts (e.g. several requests failing at once).
  items = [
    ...items.filter((item) => !(item.tone === tone && item.title === title)),
    { id, tone, title, ...options },
  ].slice(-4);
  emit();
  return id;
}

export const toast = {
  success: (title: string, options?: ToastOptions) => push('success', title, options),
  error: (title: string, options?: ToastOptions) => push('error', title, options),
  info: (title: string, options?: ToastOptions) => push('info', title, options),
  dismiss(id: number) {
    items = items.filter((item) => item.id !== id);
    emit();
  },
  clear() {
    items = [];
    emit();
  },
};

export const toastStore = {
  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => items,
};
