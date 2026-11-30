import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-label' | 'children'
> {
  /** Accessible name (also shown as a tooltip). Required: icon-only buttons have no text. */
  label: string;
  icon: ReactNode;
  variant?: 'ghost' | 'outline' | 'danger';
  size?: 'sm' | 'md';
  /** Set to false when the surrounding UI already explains the button. */
  tooltip?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const variants = {
  ghost: 'text-muted hover:bg-neutral-soft hover:text-text',
  outline: 'border border-border-control bg-surface text-text hover:bg-surface-muted',
  danger: 'text-danger-text hover:bg-danger-soft',
};

export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  tooltip = true,
  className,
  type = 'button',
  ref,
  ...props
}: IconButtonProps) {
  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-control transition-colors disabled:opacity-60 [&>svg]:size-4',
        size === 'sm' ? 'size-8' : 'size-10',
        variants[variant],
        className,
      )}
      {...props}
    >
      {icon}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
}
