import type { ReactNode } from 'react';
import * as RadixSelect from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useFieldControlProps } from '@/components/forms/FormField';
import { controlStyles } from './Input';

export interface SelectOption {
  /** `''` is allowed and means "no value" (e.g. "All statuses", "None"). */
  value: string;
  label: string;
  /** Secondary line shown in the list only. */
  description?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  name?: string;
  className?: string;
  size?: 'sm' | 'md';
  'aria-label'?: string;
  'aria-labelledby'?: string;
  onBlur?: () => void;
}

/** Radix forbids `''` as an item value, so the empty option travels under a sentinel. */
const EMPTY = '__empty__';
const toInternal = (value: string) => (value === '' ? EMPTY : value);
const fromInternal = (value: string) => (value === EMPTY ? '' : value);

/** Accessible single-select listbox (keyboard: arrows, type-ahead, Enter, Escape). */
export function Select({
  value,
  onValueChange,
  options,
  placeholder = 'Select…',
  disabled,
  id,
  name,
  className,
  size = 'md',
  onBlur,
  ...aria
}: SelectProps) {
  const field = useFieldControlProps();
  const hasEmptyOption = options.some((option) => option.value === '');
  const internalValue = value === '' ? (hasEmptyOption ? EMPTY : '') : value;

  return (
    <RadixSelect.Root
      value={internalValue}
      onValueChange={(next) => onValueChange(fromInternal(next))}
      disabled={disabled}
      name={name}
    >
      <RadixSelect.Trigger
        {...field}
        {...aria}
        id={id ?? field.id}
        onBlur={onBlur}
        className={cn(
          controlStyles,
          'flex items-center justify-between gap-2 text-left data-[placeholder]:text-muted',
          size === 'sm' ? 'h-8' : 'h-10',
          className,
        )}
      >
        <span className="min-w-0 truncate">
          <RadixSelect.Value placeholder={placeholder} />
        </span>
        <RadixSelect.Icon>
          <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-control border border-border bg-surface shadow-overlay animate-fade-in"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={toInternal(option.value)}
                disabled={option.disabled}
                className="relative flex cursor-pointer items-start gap-2 rounded-md py-2 pr-8 pl-2 text-sm text-text outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-primary-soft"
              >
                <div className="min-w-0">
                  <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                  {option.description && <div className="text-xs text-muted">{option.description}</div>}
                </div>
                <RadixSelect.ItemIndicator className="absolute top-2.5 right-2">
                  <Check className="size-4 text-primary" aria-hidden="true" />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
