import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

interface OverlayBaseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** Announced with the title when the dialog opens. */
  description?: ReactNode;
  /** Sticky action row (usually Cancel + a submit button that targets the form via `form="…"`). */
  footer?: ReactNode;
  children: ReactNode;
  /** Keep the dialog open on outside click / Escape (e.g. while a mutation is running). */
  dismissible?: boolean;
}

export interface ModalProps extends OverlayBaseProps {
  size?: 'sm' | 'md' | 'lg';
}

export interface DrawerProps extends OverlayBaseProps {
  size?: 'md' | 'lg';
}

const overlayClass = 'fixed inset-0 z-50 bg-text/45 animate-fade-in';

function Header({ title, description }: Pick<OverlayBaseProps, 'title' | 'description'>) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
      <div className="min-w-0">
        <Dialog.Title className="text-base font-semibold text-text">{title}</Dialog.Title>
        {description && (
          <Dialog.Description className="mt-1 text-sm text-muted">{description}</Dialog.Description>
        )}
      </div>
      <Dialog.Close
        aria-label="Close"
        className="-mt-1 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-neutral-soft hover:text-text"
      >
        <X className="size-4" aria-hidden="true" />
      </Dialog.Close>
    </div>
  );
}

function guard(dismissible: boolean) {
  return dismissible ? undefined : (event: Event) => event.preventDefault();
}

/** Centered dialog. Focus is trapped inside and returns to the trigger on close. */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  size = 'md',
  dismissible = true,
}: ModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          onInteractOutside={guard(dismissible)}
          onEscapeKeyDown={guard(dismissible)}
          className={cn(
            'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-card bg-surface shadow-overlay animate-pop-in',
            size === 'sm' && 'max-w-md',
            size === 'md' && 'max-w-xl',
            size === 'lg' && 'max-w-3xl',
          )}
        >
          <Header title={title} description={description} />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Side panel for create/edit forms; full width on small screens. */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  size = 'md',
  dismissible = true,
}: DrawerProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          onInteractOutside={guard(dismissible)}
          onEscapeKeyDown={guard(dismissible)}
          className={cn(
            'fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-surface shadow-overlay animate-slide-in-right',
            size === 'md' ? 'sm:max-w-lg' : 'sm:max-w-2xl',
          )}
        >
          <Header title={title} description={description} />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
