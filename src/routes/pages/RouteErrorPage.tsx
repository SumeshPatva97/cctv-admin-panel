import { AlertTriangle } from 'lucide-react';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { Button } from '@/components/ui/Button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { isApiError } from '@/services/api/errors';
import { NotFoundPage } from './NotFoundPage';

function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /dynamically imported module|Importing a module script failed|Loading chunk|Failed to fetch/i.test(
    error.message,
  );
}

/**
 * Route-level error boundary. Catches render errors and failed lazy chunks for the route
 * subtree it is attached to, so one broken screen never blanks the whole application.
 */
export function RouteErrorPage({ fullScreen = false }: { fullScreen?: boolean }) {
  const error = useRouteError();
  useDocumentTitle('Something went wrong');

  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;

  const chunk = isChunkLoadError(error);
  const requestId = isApiError(error) ? error.requestId : null;

  if (import.meta.env.DEV) console.error(error);

  return (
    <section
      role="alert"
      aria-labelledby="route-error-title"
      className={
        fullScreen
          ? 'flex min-h-dvh flex-col items-center justify-center px-6 py-16 text-center'
          : 'flex flex-1 flex-col items-center justify-center px-6 py-16 text-center'
      }
    >
      <div
        className="mb-4 flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger-text"
        aria-hidden="true"
      >
        <AlertTriangle className="size-6" />
      </div>
      <h1 id="route-error-title" className="text-xl font-semibold text-text">
        {chunk ? 'A new version is available' : 'This page ran into a problem'}
      </h1>
      <p className="mt-2 max-w-md text-sm text-muted">
        {chunk
          ? 'The application was updated while you had it open. Reload to get the latest version.'
          : 'Something unexpected happened while showing this page. Reloading usually fixes it; your saved data is not affected.'}
      </p>
      {requestId && (
        <p className="mt-2 text-xs text-muted">
          Reference: <code className="rounded bg-neutral-soft px-1 py-0.5 font-mono">{requestId}</code>
        </p>
      )}
      <Button className="mt-5" onClick={() => window.location.reload()}>
        Reload page
      </Button>
    </section>
  );
}
