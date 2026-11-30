import { NavLink } from 'react-router';
import { Cctv } from 'lucide-react';
import { cn } from '@/lib/cn';
import { env } from '@/lib/env';
import { visibleNavSections } from '@/routes/navigation';
import { useCurrentUser } from '@/state/auth/hooks';

export function Brand({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-control bg-primary text-on-primary"
        aria-hidden="true"
      >
        <Cctv className="size-4.5" />
      </span>
      <span className="truncate text-sm font-semibold text-text">{env.appName}</span>
    </div>
  );
}

/**
 * Permission-filtered primary navigation. Rendered inside the fixed desktop sidebar and
 * inside the mobile drawer (`onNavigate` closes the drawer).
 */
export function SidebarNav({ onNavigate, idPrefix = 'nav' }: { onNavigate?: () => void; idPrefix?: string }) {
  const user = useCurrentUser();
  const sections = visibleNavSections(user);

  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
      {sections.length === 0 && (
        <p className="px-2 text-sm text-muted">
          {user.mustChangePassword || user.mfaEnrollmentRequired
            ? 'Finish securing your account to continue.'
            : 'No pages are available for your account.'}
        </p>
      )}
      {sections.map((section) => {
        const headingId = `${idPrefix}-${section.id}`;
        return (
          <div key={section.id} className="mb-5 last:mb-0">
            <h2
              id={headingId}
              className="mb-1.5 px-2 text-xs font-semibold tracking-wide text-muted uppercase"
            >
              {section.label}
            </h2>
            <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
              {section.items.map((item) => (
                <li key={item.id}>
                  <NavLink
                    to={item.to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-control px-2.5 py-2 text-sm font-medium transition-colors',
                        isActive
                          ? 'bg-primary-soft text-primary'
                          : 'text-neutral-text hover:bg-neutral-soft hover:text-text',
                      )
                    }
                  >
                    <item.icon className="size-4.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
