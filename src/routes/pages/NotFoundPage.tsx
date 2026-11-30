import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { buttonStyles } from '@/components/ui/Button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/**
 * 404 for unknown URLs. Also exported for features to render when a record id does not
 * exist (the API answers `NOT_FOUND` for missing *and* out-of-scope records).
 */
export function NotFoundPage({
  title = 'Page not found',
  description = 'The page you are looking for does not exist or has moved.',
  backTo = '/',
  backLabel = 'Go to your home page',
}: {
  title?: string;
  description?: string;
  backTo?: string;
  backLabel?: string;
}) {
  useDocumentTitle(title);
  return (
    <section
      aria-labelledby="not-found-title"
      className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center"
    >
      <div
        className="mb-4 flex size-12 items-center justify-center rounded-full bg-neutral-soft text-muted"
        aria-hidden="true"
      >
        <Compass className="size-6" />
      </div>
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">Error 404</p>
      <h1 id="not-found-title" className="mt-1 text-xl font-semibold text-text">
        {title}
      </h1>
      <p className="mt-2 max-w-md text-sm text-muted">{description}</p>
      <Link to={backTo} className={buttonStyles({ variant: 'secondary', className: 'mt-5' })}>
        {backLabel}
      </Link>
    </section>
  );
}
