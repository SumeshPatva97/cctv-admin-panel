import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/lib/cn';

export interface PageHeaderProps {
  /** Page heading (`<h1>`). */
  title: ReactNode;
  /** Browser tab title; defaults to `title` when that is a string. `false` leaves the tab title to a child page. */
  documentTitle?: string | false;
  description?: ReactNode;
  /** Right-aligned primary actions. */
  actions?: ReactNode;
  /** "Back to …" link above the title (detail pages). */
  back?: { to: string; label: string };
  /** Inline content next to the title (e.g. a status badge). */
  meta?: ReactNode;
  className?: string;
}

/** Page title block. Every page renders exactly one; it also sets the document title. */
export function PageHeader({
  title,
  documentTitle,
  description,
  actions,
  back,
  meta,
  className,
}: PageHeaderProps) {
  useDocumentTitle(
    documentTitle === false ? undefined : (documentTitle ?? (typeof title === 'string' ? title : undefined)),
  );

  return (
    <header className={cn('mb-5 flex flex-col gap-3', className)}>
      {back && (
        <Link
          to={back.to}
          className="inline-flex w-fit items-center gap-1 rounded text-sm font-medium text-primary hover:text-primary-hover hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-text sm:text-2xl">{title}</h1>
            {meta}
          </div>
          {description && <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
