import type { ReactNode } from 'react';
import * as RadixTabs from '@radix-ui/react-tabs';
import { NavLink } from 'react-router';
import { cn } from '@/lib/cn';

const listClass = 'flex gap-1 overflow-x-auto border-b border-border';
const tabClass =
  '-mb-px inline-flex items-center gap-2 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted hover:text-text';
const tabActive = 'border-primary text-primary';

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  /** Accessible name of the tab list. */
  label: string;
  items: readonly TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}

/** In-page tabs (state lives in the component or the caller). Arrow keys move between tabs. */
export function Tabs({ label, items, value, defaultValue, onValueChange, className }: TabsProps) {
  return (
    <RadixTabs.Root
      value={value}
      defaultValue={defaultValue ?? items[0]?.value}
      onValueChange={onValueChange}
      className={className}
    >
      <RadixTabs.List aria-label={label} className={listClass}>
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className={cn(tabClass, 'data-[state=active]:border-primary data-[state=active]:text-primary')}
          >
            {item.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content key={item.value} value={item.value} className="pt-4">
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

export interface NavTabItem {
  to: string;
  label: ReactNode;
  /** Match only the exact path. */
  end?: boolean;
}

/** Route-backed tabs: each tab is a link, the active one gets `aria-current="page"`. */
export function NavTabs({
  label,
  items,
  className,
}: {
  label: string;
  items: readonly NavTabItem[];
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn(listClass, className)}>
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => cn(tabClass, isActive && tabActive)}
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
