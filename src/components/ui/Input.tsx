import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { useFieldControlProps } from '@/components/forms/FormField';

export const controlStyles =
  'w-full rounded-control border border-border-control bg-surface px-3 text-sm text-text placeholder:text-muted/80 transition-colors hover:border-text/60 focus-visible:border-primary disabled:bg-surface-muted disabled:text-muted disabled:hover:border-border-control aria-invalid:border-danger read-only:bg-surface-muted';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Decorative icon inside the left edge. */
  leftIcon?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Input({ className, leftIcon, type = 'text', ref, ...props }: InputProps) {
  const field = useFieldControlProps();
  const input = (
    <input
      ref={ref}
      type={type}
      {...field}
      {...props}
      className={cn(controlStyles, 'h-10', leftIcon && 'pl-9', className)}
    />
  );
  if (!leftIcon) return input;
  return (
    <div className="relative w-full">
      <span
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted [&>svg]:size-4"
        aria-hidden="true"
      >
        {leftIcon}
      </span>
      {input}
    </div>
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ className, rows = 3, ref, ...props }: TextareaProps) {
  const field = useFieldControlProps();
  return (
    <textarea
      ref={ref}
      rows={rows}
      {...field}
      {...props}
      className={cn(controlStyles, 'min-h-20 py-2 leading-relaxed', className)}
    />
  );
}

export type DateInputProps = Omit<InputProps, 'type'>;

/** Calendar date (`YYYY-MM-DD`) using the platform date picker. */
export function DateInput(props: DateInputProps) {
  return <Input type="date" {...props} />;
}
