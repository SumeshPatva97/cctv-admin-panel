import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartTheme } from '@/lib/chartTheme';
import { formatCalendarDate, formatDuration } from '@/lib/datetime';
import type { AttendanceSummary } from '@/types/api';

type Day = AttendanceSummary['days'][number];

interface Row extends Day {
  label: string;
  hours: number;
}

function HoursTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Row }[] }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-control border border-border bg-surface px-3 py-2 text-xs shadow-overlay">
      <p className="font-semibold text-text">{formatCalendarDate(row.localWorkDate, 'EEE, d MMM yyyy')}</p>
      <p className="mt-1 text-text">Worked {formatDuration(row.netWorkSeconds)}</p>
      {row.isLate && <p className="text-muted">Late arrival</p>}
      {row.status === 'IN_PROGRESS' && <p className="text-muted">Still in progress</p>}
    </div>
  );
}

/**
 * Net worked hours per day (one series, so no legend: the card title names it). The table
 * next to it carries the exact values and the late/in-progress markers.
 */
export function HoursChart({ days }: { days: readonly Day[] }) {
  const rows: Row[] = days.map((day) => ({
    ...day,
    label: formatCalendarDate(day.localWorkDate, 'd MMM'),
    hours: Math.round((day.netWorkSeconds / 3600) * 100) / 100,
  }));

  return (
    <div
      className="h-56 w-full"
      role="img"
      aria-label={`Column chart of hours worked per day for ${rows.length} days. The table lists the exact values.`}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: -16 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke={chartTheme.grid} />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={{ stroke: chartTheme.grid }}
            tick={{ fill: chartTheme.axis, fontSize: 11 }}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fill: chartTheme.axis, fontSize: 11 }}
            width={44}
            unit="h"
          />
          <Tooltip content={<HoursTooltip />} cursor={{ fill: chartTheme.grid, opacity: 0.5 }} />
          <Bar
            dataKey="hours"
            name="Hours worked"
            fill={chartTheme.primary}
            maxBarSize={24}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
