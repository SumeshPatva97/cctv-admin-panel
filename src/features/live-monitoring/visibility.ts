import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

/** False while the browser tab is hidden (other tab, minimised or covered window). */
export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState !== 'hidden',
    () => true,
  );
}

/**
 * True while at least part of the element is inside the viewport. Browsers without
 * `IntersectionObserver` report every element as visible.
 */
export function useInView(ref: RefObject<Element | null>, threshold = 0.2): boolean {
  const supported = typeof IntersectionObserver === 'function';
  const [inView, setInView] = useState(!supported);

  useEffect(() => {
    const element = ref.current;
    if (!element || !supported) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, supported, threshold]);

  return inView;
}
