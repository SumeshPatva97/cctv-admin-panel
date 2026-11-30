import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';
import { buttonStyles } from '@/components/ui/Button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/** 403 — rendered in place by `<RequirePermission>` (the URL does not change). */
export function ForbiddenPage() {
  useDocumentTitle('Access denied');
  return (
    <section
      aria-labelledby="forbidden-title"
      className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center"
    >
      <div
        className="mb-4 flex size-12 items-center justify-center rounded-full bg-warning-soft text-warning-text"
        aria-hidden="true"
      >
        <ShieldAlert className="size-6" />
      </div>
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">Error 403</p>
      <h1 id="forbidden-title" className="mt-1 text-xl font-semibold text-text">
        You do not have access to this page
      </h1>
      <p className="mt-2 max-w-md text-sm text-muted">
        Your role does not include the permission this page needs. If you think you should have access, ask an
        administrator to review your role.
      </p>
      <Link to="/" className={buttonStyles({ variant: 'secondary', className: 'mt-5' })}>
        Go to your home page
      </Link>
    </section>
  );
}
