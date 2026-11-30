import { Suspense, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Globe, Menu, X } from 'lucide-react';
import { Outlet, useLocation } from 'react-router';
import { IconButton } from '@/components/ui/IconButton';
import { PageLoader } from '@/components/ui/feedback';
import { useCurrentUser, useOrgTime } from '@/state/auth/hooks';
import { Brand, SidebarNav } from './SidebarNav';
import { UserMenu } from './UserMenu';

const MAIN_ID = 'main-content';

/**
 * Authenticated application frame: skip link, sidebar (a drawer below `lg`), top bar and
 * the routed page inside `<main>`. Pages render a `<PageHeader>` and their content; they
 * never render their own chrome.
 */
export function AppShell() {
  const user = useCurrentUser();
  const orgTime = useOrgTime();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  // On navigation: start at the top and move focus to the page so keyboard and screen-reader
  // users land on the new content rather than staying on the clicked link.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="min-h-dvh bg-app">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only-focusable top-3 left-3 z-[90] rounded-control bg-primary px-4 py-2 text-sm font-medium text-on-primary"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 shrink-0 items-center border-b border-border px-4">
          <Brand />
        </div>
        <SidebarNav idPrefix="nav-desktop" />
      </aside>

      {/* Mobile / tablet navigation drawer */}
      <Dialog.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-text/45 animate-fade-in lg:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-surface shadow-overlay animate-slide-in-left lg:hidden"
          >
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4">
              <Dialog.Title asChild>
                <div>
                  <span className="sr-only">Navigation</span>
                  <Brand />
                </div>
              </Dialog.Title>
              <Dialog.Close
                aria-label="Close navigation"
                className="inline-flex size-9 items-center justify-center rounded-control text-muted hover:bg-neutral-soft hover:text-text"
              >
                <X className="size-4" aria-hidden="true" />
              </Dialog.Close>
            </div>
            <SidebarNav idPrefix="nav-mobile" onNavigate={() => setMobileNavOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <div className="flex min-h-dvh flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 sm:px-6">
          <IconButton
            label="Open navigation"
            icon={<Menu />}
            tooltip={false}
            className="lg:hidden"
            aria-haspopup="dialog"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen(true)}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-text">{user.organization.name}</p>
            <p className="flex items-center gap-1 truncate text-xs text-muted">
              <Globe className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                <span className="sr-only">Times shown in </span>
                {orgTime.timezone} ({orgTime.timezoneLabel})
              </span>
            </p>
          </div>
          <UserMenu />
        </header>

        <main
          id={MAIN_ID}
          ref={mainRef}
          tabIndex={-1}
          className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-4 py-5 outline-none sm:px-6 sm:py-6"
        >
          <Suspense fallback={<PageLoader label="Loading page" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
