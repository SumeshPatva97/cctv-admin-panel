import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/cn';
import { useFieldControlProps } from '@/components/forms/FormField';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Visible label. Omit only when an `aria-label`/`aria-labelledby` is supplied. */
  label?: ReactNode;
  description?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({ label, description, className, id, ref, ...props }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? `checkbox-${generatedId}`;
  const descriptionId = description ? `${inputId}-description` : undefined;

  const input = (
    <input
      ref={ref}
      id={inputId}
      type="checkbox"
      aria-describedby={descriptionId}
      className={cn(
        'mt-0.5 size-4 shrink-0 rounded border-border-control accent-primary disabled:opacity-60',
        !label && className,
      )}
      {...props}
    />
  );

  if (!label) return input;

  return (
    <div className={cn('flex items-start gap-2', className)}>
      {input}
      <div className="min-w-0">
        <label htmlFor={inputId} className={cn('text-sm text-text', props.disabled && 'text-muted')}>
          {label}
        </label>
        {description && (
          <p id={descriptionId} className="text-xs text-muted">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  onBlur?: () => void;
}

/** On/off toggle (`role="switch"`). Shows On/Off text so state is not conveyed by colour alone. */
export function Switch({ checked, onCheckedChange, disabled, id, className, onBlur, ...aria }: SwitchProps) {
  const field = useFieldControlProps();
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <button
        type="button"
        role="switch"
        {...field}
        {...aria}
        id={id ?? field.id}
        aria-checked={checked}
        disabled={disabled}
        onBlur={onBlur}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-60',
          checked ? 'border-primary bg-primary' : 'border-border-control bg-neutral-soft',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-block size-4 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1 bg-border-control',
          )}
        />
      </button>
      <span className="text-sm text-muted" aria-hidden="true">
        {checked ? 'On' : 'Off'}
      </span>
    </span>
  );
}
