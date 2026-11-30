import { useId } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PageMeta } from '@/types/api';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { cn } from '@/lib/cn';

export interface PaginationProps {
  /** `meta` from a list response. Renders nothing until the first page has loaded. */
  meta: PageMeta | undefined;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  /** What is being paged, for the nav's accessible name (e.g. "Employees"). */
  label?: string;
  className?: string;
}

export function Pagination({
  meta,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  label = 'Results',
  className,
}: PaginationProps) {
  const pageSizeLabelId = useId();
  if (!meta || meta.total === 0) return null;

  const { page, pageSize, total } = meta;
  const totalPages = Math.max(1, meta.totalPages);
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);

  return (
    <nav
      aria-label={`${label} pagination`}
      className={cn(
        'flex flex-col gap-3 border-t border-border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <p className="text-muted" aria-live="polite">
        Showing <span className="font-medium text-text">{first.toLocaleString()}</span>–
        <span className="font-medium text-text">{last.toLocaleString()}</span> of{' '}
        <span className="font-medium text-text">{total.toLocaleString()}</span>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <span id={pageSizeLabelId} className="text-muted">
              Rows per page
            </span>
            <Select
              aria-labelledby={pageSizeLabelId}
              size="sm"
              className="w-20"
              value={String(pageSize)}
              onValueChange={(value) => onPageSizeChange(Number(value))}
              options={pageSizeOptions.map((size) => ({ value: String(size), label: String(size) }))}
            />
          </div>
        )}
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<ChevronLeft />}
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            Previous
          </Button>
          <span className="text-muted whitespace-nowrap">
            Page {page} of {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            rightIcon={<ChevronRight />}
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </Button>
        </div>
      </div>
    </nav>
  );
}
