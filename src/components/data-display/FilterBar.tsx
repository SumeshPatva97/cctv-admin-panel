import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

export interface FilterBarProps {
  /** Filter controls (SearchInput, FilterField + Select, DateRangePicker, …). */
  children: ReactNode;
  /** Shows "Clear filters" when true. */
  hasActiveFilters?: boolean;
  onReset?: () => void;
  /** Accessible name of the search landmark, e.g. "Filter employees". */
  label: string;
  className?: string;
}

/** A `search` landmark holding a list's filters; wraps on small screens. */
export function FilterBar({ children, hasActiveFilters, onReset, label, className }: FilterBarProps) {
  return (
    <div
      role="search"
      aria-label={label}
      className={cn(
        'flex flex-col gap-3 border-b border-border p-4 md:flex-row md:flex-wrap md:items-end',
        className,
      )}
    >
      {children}
      {onReset && hasActiveFilters && (
        <Button variant="ghost" size="md" leftIcon={<X />} onClick={onReset} className="md:ml-auto">
          Clear filters
        </Button>
      )}
    </div>
  );
}

/** A labelled slot for one filter control. The label is always visible. */
export function FilterField({
  label,
  children,
  className,
}: {
  label: string;
  /** Receives the id to put on the control (or to use as `aria-labelledby`). */
  children: (ids: { id: string; labelId: string }) => ReactNode;
  className?: string;
}) {
  const base = useId();
  const id = `filter-${base}`;
  const labelId = `${id}-label`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1 md:w-44', className)}>
      <label id={labelId} htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children({ id, labelId })}
    </div>
  );
}

export interface SearchInputProps {
  /** The committed value (usually from the URL). */
  value: string;
  /** Called after the user pauses typing (or immediately on clear / Enter). */
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  debounceMs?: number;
  className?: string;
}

/** Debounced free-text search box with a visible label. */
export function SearchInput({
  value,
  onChange,
  label,
  placeholder,
  debounceMs = 300,
  className,
}: SearchInputProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [syncedValue, setSyncedValue] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Follow external changes (back/forward navigation, "Clear filters").
  if (value !== syncedValue) {
    setSyncedValue(value);
    setDraft(value);
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const commit = (next: string, immediate: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    if (immediate) {
      onChange(next);
      return;
    }
    timer.current = setTimeout(() => onChange(next), debounceMs);
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-1 md:w-64', className)}>
      <label htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type="search"
          value={draft}
          placeholder={placeholder}
          leftIcon={<Search />}
          autoComplete="off"
          className="pr-9 [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            commit(next.trim(), false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit(draft.trim(), true);
          }}
        />
        {draft && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            className="absolute inset-y-0 right-1 my-auto inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-text"
            onClick={() => {
              setDraft('');
              commit('', true);
            }}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
