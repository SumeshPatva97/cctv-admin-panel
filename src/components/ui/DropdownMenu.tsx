import type { ReactElement, ReactNode } from 'react';
import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/cn';

export interface DropdownMenuProps {
  /** The button that opens the menu (must forward its ref — ui Button/IconButton do). */
  trigger: ReactElement;
  children: ReactNode;
  align?: 'start' | 'end';
  /** Accessible name for the menu when the trigger alone is not descriptive. */
  label?: string;
}

/** Action menu (keyboard: Enter/Space/ArrowDown to open, arrows to move, Escape to close). */
export function DropdownMenu({ trigger, children, align = 'end', label }: DropdownMenuProps) {
  return (
    <RadixMenu.Root>
      <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align={align}
          sideOffset={4}
          aria-label={label}
          className="z-[60] min-w-44 rounded-control border border-border bg-surface p-1 shadow-overlay animate-fade-in"
        >
          {children}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

export interface DropdownMenuItemProps {
  onSelect?: () => void;
  icon?: ReactNode;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  children: ReactNode;
}

export function DropdownMenuItem({
  onSelect,
  icon,
  tone = 'default',
  disabled,
  children,
}: DropdownMenuItemProps) {
  return (
    <RadixMenu.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50',
        tone === 'danger'
          ? 'text-danger-text data-[highlighted]:bg-danger-soft'
          : 'text-text data-[highlighted]:bg-primary-soft',
      )}
    >
      {icon && (
        <span className="inline-flex shrink-0 [&>svg]:size-4" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </RadixMenu.Item>
  );
}

export function DropdownMenuLabel({ children }: { children: ReactNode }) {
  return <RadixMenu.Label className="px-2 py-1.5 text-xs font-medium text-muted">{children}</RadixMenu.Label>;
}

export function DropdownMenuSeparator() {
  return <RadixMenu.Separator className="my-1 h-px bg-border" />;
}
