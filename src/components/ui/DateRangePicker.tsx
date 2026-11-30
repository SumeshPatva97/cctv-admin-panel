import { useId } from 'react';
import { CalendarRange } from 'lucide-react';
import { addCalendarDays } from '@/lib/datetime';
import { cn } from '@/lib/cn';
import type { IsoDate } from '@/types/api';
import { Button } from './Button';
import { DropdownMenu, DropdownMenuItem } from './DropdownMenu';
import { DateInput } from './Input';

export interface DateRange {
  /** `YYYY-MM-DD` or `''` when unset. */
  from: IsoDate | '';
  to: IsoDate | '';
}

export interface DateRangePreset {
  label: string;
  range: (today: IsoDate) => DateRange;
}

export const DEFAULT_DATE_PRESETS: readonly DateRangePreset[] = [
  { label: 'Today', range: (today) => ({ from: today, to: today }) },
  {
    label: 'Yesterday',
    range: (today) => ({ from: addCalendarDays(today, -1), to: addCalendarDays(today, -1) }),
  },
  { label: 'Last 7 days', range: (today) => ({ from: addCalendarDays(today, -6), to: today }) },
  { label: 'Last 30 days', range: (today) => ({ from: addCalendarDays(today, -29), to: today }) },
  { label: 'This month', range: (today) => ({ from: `${today.slice(0, 8)}01`, to: today }) },
];

export interface DateRangePickerProps {
  /** Group label, e.g. "Date range". Always visible. */
  label: string;
  value: DateRange;
  onChange: (range: DateRange) => void;
  /**
   * Today's date in the organization timezone (`useOrgTime().today()`), used for presets
   * and as the default upper bound. Never derive this from the browser clock's local date.
   */
  today: IsoDate;
  presets?: readonly DateRangePreset[] | false;
  /** Latest selectable date (defaults to no limit). */
  max?: IsoDate;
  min?: IsoDate;
  className?: string;
}

/**
 * From/to calendar-date pair with quick presets. Uses native date inputs, so it is fully
 * keyboard operable and uses the platform picker on touch devices.
 */
export function DateRangePicker({
  label,
  value,
  onChange,
  today,
  presets = DEFAULT_DATE_PRESETS,
  max,
  min,
  className,
}: DateRangePickerProps) {
  const id = useId();
  const fromId = `${id}-from`;
  const toId = `${id}-to`;

  return (
    <fieldset className={cn('flex min-w-0 flex-col gap-1', className)}>
      <legend className="mb-1 text-xs font-medium text-muted">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={fromId} className="sr-only">
          {label}: from
        </label>
        <DateInput
          id={fromId}
          className="w-auto min-w-36 flex-1"
          value={value.from}
          min={min}
          max={value.to || max}
          onChange={(event) => onChange({ from: event.target.value, to: value.to })}
        />
        <span className="text-muted" aria-hidden="true">
          –
        </span>
        <label htmlFor={toId} className="sr-only">
          {label}: to
        </label>
        <DateInput
          id={toId}
          className="w-auto min-w-36 flex-1"
          value={value.to}
          min={value.from || min}
          max={max}
          onChange={(event) => onChange({ from: value.from, to: event.target.value })}
        />
        {presets && presets.length > 0 && (
          <DropdownMenu
            label={`${label} presets`}
            trigger={
              <Button variant="secondary" leftIcon={<CalendarRange />}>
                Presets
              </Button>
            }
          >
            {presets.map((preset) => (
              <DropdownMenuItem key={preset.label} onSelect={() => onChange(preset.range(today))}>
                {preset.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenu>
        )}
      </div>
    </fieldset>
  );
}
