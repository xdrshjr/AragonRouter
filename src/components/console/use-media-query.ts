'use client';

import { useEffect, useState } from 'react';

/**
 * Whether a CSS media query currently matches.
 *
 * `false` during the server render and on the first client render (no `window`), then the
 * real answer after mount - so the markup the server sent always matches the first client
 * render and hydration cannot mismatch. Follows later changes (rotating a phone).
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const update = (): void => {
      setMatches(list.matches);
    };
    update();
    list.addEventListener('change', update);
    return () => {
      list.removeEventListener('change', update);
    };
  }, [query]);
  return matches;
}

/** Below Tailwind's `md` breakpoint: the key table becomes a list of cards. */
export const NARROW_QUERY = '(max-width: 767px)';
