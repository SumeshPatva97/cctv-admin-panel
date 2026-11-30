import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';

export type SortDirection = 'asc' | 'desc';

/** Parse the contract's `field:asc|desc` sort string. */
export function parseSort(sort: string | undefined): { field: string; direction: SortDirection } | null {
  if (!sort) return null;
  const [field, direction] = sort.split(':');
  if (!field) return null;
  return { field, direction: direction === 'desc' ? 'desc' : 'asc' };
}

export interface Column<T> {
  /** Stable column id. */
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** API sort field (from the endpoint's allowlist). Makes the header a sort button. */
  sortField?: string;
  align?: 'left' | 'right' | 'center';
  /** Extra classes for both header and body cells (e.g. `hidden md:table-cell`). */
  className?: string;
  /** Marks the cell that identifies the row (`<th scope="row">`). */
  rowHeader?: boolean;
}

export interface DataTableProps<T> {
  /** Accessible name of the table (rendered as a visually hidden caption). */
  caption: string;
  columns: readonly Column<T>[];
  rows: readonly T[] | undefined;
  rowKey: (row: T) => string;
  /** First load: skeleton rows. */
  isLoading?: boolean;
  /** Background refetch: dims the body and sets `aria-busy`. */
  isFetching?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** Rendered when there are no rows (use `EmptyState`). */
  empty?: ReactNode;
  /** Current sort as `field:asc|desc`. */
  sort?: string;
  onSortChange?: (sort: string) => void;
  /** Optional expanded content rendered in a full-width row under the row. */
  renderExpanded?: (row: T) => ReactNode | null;
  skeletonRows?: number;
  className?: string;
}

const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

/**
 * Semantic data table with sortable headers and built-in loading / empty / error rows.
 * Scrolls horizontally inside its own container on narrow screens.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  isLoading = false,
  isFetching = false,
  error,
  onRetry,
  empty,
  sort,
  onSortChange,
  renderExpanded,
  skeletonRows = 6,
  className,
}: DataTableProps<T>) {
  const current = parseSort(sort);
  const colSpan = columns.length;
  const showError = Boolean(error) && !isLoading;
  const showEmpty = !isLoading && !showError && (rows?.length ?? 0) === 0;

  return (
    // `relative` makes this the containing block, so visually-hidden (absolutely positioned)
    // content inside off-screen cells is clipped here instead of widening the page.
    <div className={cn('relative overflow-x-auto', className)}>
      <table
        className="w-full min-w-max border-collapse text-sm"
        aria-busy={isLoading || isFetching || undefined}
      >
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border bg-surface-muted">
            {columns.map((column) => {
              const active = column.sortField !== undefined && current?.field === column.sortField;
              const direction = active ? current.direction : undefined;
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={
                    column.sortField && onSortChange
                      ? direction === 'asc'
                        ? 'ascending'
                        : direction === 'desc'
                          ? 'descending'
                          : 'none'
                      : undefined
                  }
                  className={cn(
                    'px-4 py-2.5 text-xs font-semibold tracking-wide whitespace-nowrap text-muted uppercase',
                    alignClass[column.align ?? 'left'],
                    column.className,
                  )}
                >
                  {column.sortField && onSortChange ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSortChange(`${column.sortField}:${active && direction === 'asc' ? 'desc' : 'asc'}`)
                      }
                      className={cn(
                        '-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 uppercase hover:text-text',
                        active && 'text-text',
                      )}
                    >
                      {column.header}
                      {direction === 'asc' ? (
                        <ArrowUp className="size-3.5" aria-hidden="true" />
                      ) : direction === 'desc' ? (
                        <ArrowDown className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronsUpDown className="size-3.5 opacity-60" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className={cn(isFetching && !isLoading && 'opacity-60 transition-opacity')}>
          {isLoading &&
            Array.from({ length: skeletonRows }, (_, rowIndex) => (
              <tr key={`skeleton-${rowIndex}`} className="border-b border-border last:border-b-0">
                {columns.map((column, columnIndex) => (
                  <td key={column.id} className={cn('px-4 py-3', column.className)}>
                    {rowIndex === 0 && columnIndex === 0 && <span className="sr-only">Loading</span>}
                    <Skeleton className={cn('h-4', columnIndex === 0 ? 'w-32' : 'w-20')} />
                  </td>
                ))}
              </tr>
            ))}

          {showError && (
            <tr>
              <td colSpan={colSpan}>
                <ErrorState error={error} onRetry={onRetry} compact />
              </td>
            </tr>
          )}

          {showEmpty && (
            <tr>
              <td colSpan={colSpan}>{empty ?? <EmptyState title="Nothing to show" compact />}</td>
            </tr>
          )}

          {!isLoading &&
            !showError &&
            rows?.map((row) => {
              const expanded = renderExpanded?.(row);
              const key = rowKey(row);
              return [
                <tr key={key} className="border-b border-border last:border-b-0 hover:bg-surface-muted/60">
                  {columns.map((column) => {
                    const cellClass = cn(
                      'px-4 py-3 align-middle text-text',
                      alignClass[column.align ?? 'left'],
                      column.className,
                    );
                    return column.rowHeader ? (
                      <th key={column.id} scope="row" className={cn(cellClass, 'font-medium')}>
                        {column.cell(row)}
                      </th>
                    ) : (
                      <td key={column.id} className={cellClass}>
                        {column.cell(row)}
                      </td>
                    );
                  })}
                </tr>,
                expanded ? (
                  <tr
                    key={`${key}-expanded`}
                    className="border-b border-border bg-surface-muted/60 last:border-b-0"
                  >
                    <td colSpan={colSpan} className="px-4 py-3">
                      {expanded}
                    </td>
                  </tr>
                ) : null,
              ];
            })}
        </tbody>
      </table>
    </div>
  );
}
