'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  INITIAL_VIEW,
  mergePoolUrl,
  parsePoolUrl,
  type PoolView,
} from '@/components/console/providers/credential-pool-state';

/** How long the view must hold still before the address bar follows it. */
export const URL_WRITE_DEBOUNCE_MS = 250;

/**
 * The view encoded in the address when the page was opened.
 *
 * Read once: afterwards the component state is the source of truth and the address only
 * mirrors it, so there is no feedback loop. Needs a `<Suspense>` boundary above it (Next
 * bails out of static rendering for `useSearchParams`); outside a router it reads as the
 * default view.
 */
export function useInitialPoolView(): PoolView {
  const params = useSearchParams();
  const initial = useRef<PoolView | null>(null);
  if (initial.current === null) {
    initial.current = params ? parsePoolUrl(params) : INITIAL_VIEW;
  }
  return initial.current;
}

/**
 * Mirror the view into the query string, so a reload or a shared link restores it.
 *
 * `history.replaceState` (not `router.replace`): it adds no history entry, so Back still
 * leaves the page, and it does not trigger a server round trip on a dynamic route. Next
 * 15 folds `replaceState` into `useSearchParams`, so the router stays in step. Writes are
 * debounced; a view equal to the current address writes nothing.
 */
export function usePoolUrlSync(view: PoolView): void {
  const key = JSON.stringify(view);

  useEffect(() => {
    const timer = setTimeout(() => {
      const search = mergePoolUrl(window.location.search, JSON.parse(key) as PoolView);
      if (search === window.location.search) return;
      const { pathname, hash } = window.location;
      window.history.replaceState(window.history.state, '', `${pathname}${search}${hash}`);
    }, URL_WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [key]);
}
