import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui';
import { chartTheme } from '@/lib/chartTheme';
import { formatCalendarDate } from '@/lib/datetime';
import type { DashboardTrendPoint } from '@/types/api';

/**
 * Daily attendance for the last 14 days as stacked columns: on time + late + absent =
 * everyone scheduled that day. Status colours are backed by a legend, a hover tooltip and
 * a "View as table" alternative, so nothing depends on colour alone.
 */
const SERIES = [
  { key: 'onTime', label: 'On time', color: chartTheme.status.good },
  { key: 'late', label: 'Late', color: chartTheme.status.warning },
  { key: 'absent', label: 'Absent', color: chartTheme.status.critical },
] as const;

interface Row {
  date: string;
  label: string;
  onTime: number;
  late: number;
  absent: number;
  present: number;
}

function toRows(points: readonly DashboardTrendPoint[]): Row[] {
  return points.map((point) => ({
    date: point.date,
    label: formatCalendarDate(point.date, 'd MMM'),
    onTime: Math.max(0, point.present - point.late),
    late: point.late,
    absent: point.absent,
    present: point.present,
  }));
}

function TrendTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Row }[] }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-control border border-border bg-surface px-3 py-2 text-xs shadow-overlay">
      <p className="font-semibold text-text">{formatCalendarDate(row.date, 'EEE, d MMM yyyy')}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {SERIES.map((series) => (
          <li key={series.key} className="flex items-center justify-between gap-4 text-text">
            <span className="flex items-center gap-1.5">
              <span
                className="size-2 rounded-sm"
                style={{ backgroundColor: series.color }}
                aria-hidden="true"
              />
              {series.label}
            </span>
            <span className="font-medium tabular-nums">{row[series.key]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 border-t border-border pt-1 text-muted">
        Present {row.present} of {row.present + row.absent} scheduled
      </p>
    </div>
  );
}

export function AttendanceTrendChart({ points }: { points: readonly DashboardTrendPoint[] }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const rows = toRows(points);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text" aria-label="Legend">
          {SERIES.map((series) => (
            <li key={series.key} className="flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-sm"
                style={{ backgroundColor: series.color }}
                aria-hidden="true"
              />
              {series.label}
            </li>
          ))}
        </ul>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={view === 'table'}
          onClick={() => setView((current) => (current === 'chart' ? 'table' : 'chart'))}
        >
          {view === 'chart' ? 'View as table' : 'View as chart'}
        </Button>
      </div>

      {view === 'chart' ? (
        <div
          className="h-64 w-full"
          role="img"
          aria-label={`Stacked column chart of on-time, late and absent employees per day for ${rows.length} days. Use "View as table" for the numbers.`}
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
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={{ fill: chartTheme.axis, fontSize: 11 }}
                width={44}
              />
              <Tooltip content={<TrendTooltip />} cursor={{ fill: chartTheme.grid, opacity: 0.5 }} />
              {SERIES.map((series, index) => (
                <Bar
                  key={series.key}
                  dataKey={series.key}
                  name={series.label}
                  stackId="attendance"
                  fill={series.color}
                  // A 2px surface-coloured gap separates the stacked segments.
                  stroke={chartTheme.surface}
                  strokeWidth={2}
                  maxBarSize={24}
                  radius={index === SERIES.length - 1 ? [4, 4, 0, 0] : 0}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="relative max-h-64 overflow-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Attendance per day</caption>
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th scope="col" className="py-1.5 pr-3 text-left font-semibold">
                  Date
                </th>
                {SERIES.map((series) => (
                  <th key={series.key} scope="col" className="px-3 py-1.5 text-right font-semibold">
                    {series.label}
                  </th>
                ))}
                <th scope="col" className="py-1.5 pl-3 text-right font-semibold">
                  Scheduled
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date} className="border-b border-border last:border-b-0">
                  <th scope="row" className="py-1.5 pr-3 text-left font-medium whitespace-nowrap text-text">
                    {formatCalendarDate(row.date, 'EEE, d MMM')}
                  </th>
                  {SERIES.map((series) => (
                    <td key={series.key} className="px-3 py-1.5 text-right text-text tabular-nums">
                      {row[series.key]}
                    </td>
                  ))}
                  <td className="py-1.5 pl-3 text-right text-text tabular-nums">
                    {row.present + row.absent}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
