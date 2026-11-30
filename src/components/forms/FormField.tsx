import { createContext, useContext, useId, useMemo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface FieldControlProps {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
}

const FieldContext = createContext<FieldControlProps | null>(null);

/**
 * Props a form control must spread to be wired to its surrounding `<FormField>`
 * (id for the label, `aria-describedby` for description + error, `aria-invalid`).
 * All ui controls (Input, Textarea, Select, DateInput, Switch) call this themselves.
 */
export function useFieldControlProps(): FieldControlProps {
  return useContext(FieldContext) ?? {};
}

export interface FormFieldProps {
  label: ReactNode;
  /** Helper text shown under the label. */
  description?: ReactNode;
  /** Validation message; when set the control is marked invalid and the message is announced. */
  error?: ReactNode;
  required?: boolean;
  /** Visually hide the label (it stays available to assistive technology). */
  hideLabel?: boolean;
  className?: string;
  /** Use a specific id for the control instead of a generated one. */
  htmlFor?: string;
  children: ReactNode;
}

/** Label + description + error wiring for exactly one control. */
export function FormField({
  label,
  description,
  error,
  required,
  hideLabel,
  className,
  htmlFor,
  children,
}: FormFieldProps) {
  const generatedId = useId();
  const id = htmlFor ?? `field-${generatedId}`;
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  const control = useMemo<FieldControlProps>(
    () => ({
      id,
      'aria-describedby': describedBy,
      'aria-invalid': error ? true : undefined,
      'aria-required': required ? true : undefined,
    }),
    [id, describedBy, error, required],
  );

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className={cn('text-sm font-medium text-text', hideLabel && 'sr-only')}>
        {label}
        {required && (
          <span className="ml-0.5 text-danger-text" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {description && (
        <p id={descriptionId} className="-mt-1 text-xs text-muted">
          {description}
        </p>
      )}
      <FieldContext.Provider value={control}>{children}</FieldContext.Provider>
      {error && (
        <p id={errorId} className="flex items-start gap-1 text-xs font-medium text-danger-text">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

/** Form-level error summary (server errors that do not belong to a single field). */
export function FormError({ children, className }: { children?: ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-text',
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
