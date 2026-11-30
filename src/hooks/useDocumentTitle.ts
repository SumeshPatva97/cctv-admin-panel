import { useEffect } from 'react';
import { env } from '@/lib/env';

/**
 * Sets `document.title` to `"<title> · <app name>"` while the component is mounted.
 * `null` shows just the app name; `undefined` leaves the title alone (another component owns it).
 */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (title === undefined) return;
    document.title = title ? `${title} · ${env.appName}` : env.appName;
  }, [title]);
}
