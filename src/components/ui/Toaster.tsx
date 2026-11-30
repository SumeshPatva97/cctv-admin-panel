import { useSyncExternalStore } from 'react';
import * as RadixToast from '@radix-ui/react-toast';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast, toastStore, type ToastTone } from './toast';

const toneStyles: Record<ToastTone, { border: string; icon: string }> = {
  success: { border: 'border-l-success', icon: 'text-success-text' },
  error: { border: 'border-l-danger', icon: 'text-danger-text' },
  info: { border: 'border-l-primary', icon: 'text-primary' },
};

const toneIcon = { success: CheckCircle2, error: AlertTriangle, info: Info } as const;
const toneLabel = { success: 'Success', error: 'Error', info: 'Notice' } as const;

/** Renders the toast queue. Mount once, near the root. F8 moves focus to the toast region. */
export function Toaster() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.getSnapshot, toastStore.getSnapshot);

  return (
    <RadixToast.Provider swipeDirection="right" label="Notifications">
      {items.map((item) => {
        const Icon = toneIcon[item.tone];
        return (
          <RadixToast.Root
            key={item.id}
            // Errors interrupt; everything else is announced politely.
            type={item.tone === 'error' ? 'foreground' : 'background'}
            duration={item.duration ?? (item.tone === 'error' ? 9000 : 5000)}
            onOpenChange={(open) => {
              if (!open) toast.dismiss(item.id);
            }}
            className={cn(
              'flex items-start gap-3 rounded-control border border-l-4 border-border bg-surface p-3 shadow-overlay animate-fade-in',
              toneStyles[item.tone].border,
            )}
          >
            <Icon className={cn('mt-0.5 size-4 shrink-0', toneStyles[item.tone].icon)} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <RadixToast.Title className="text-sm font-medium text-text">
                <span className="sr-only">{toneLabel[item.tone]}: </span>
                {item.title}
              </RadixToast.Title>
              {item.description && (
                <RadixToast.Description className="mt-0.5 text-sm text-muted">
                  {item.description}
                </RadixToast.Description>
              )}
              {item.requestId && (
                <p className="mt-1 text-xs text-muted">
                  Reference: <code className="font-mono">{item.requestId}</code>
                </p>
              )}
            </div>
            <RadixToast.Close
              aria-label="Dismiss notification"
              className="-mt-1 -mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-neutral-soft hover:text-text"
            >
              <X className="size-4" aria-hidden="true" />
            </RadixToast.Close>
          </RadixToast.Root>
        );
      })}
      <RadixToast.Viewport className="fixed right-0 bottom-0 z-[80] flex w-full max-w-sm flex-col gap-2 p-4 outline-none" />
    </RadixToast.Provider>
  );
}
