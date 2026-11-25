'use client';

import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** A rendered box in CSS pixels. */
export interface ElementSize {
  width: number;
  height: number;
}

/** Round a raw measurement, or reject it when it cannot describe a visible box. */
function toUsableSize(width: number, height: number): ElementSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const roundedWidth = Math.round(width);
  const roundedHeight = Math.round(height);
  // A hidden box (display: none, a collapsed tab, print styles) measures 0x0. Writing
  // that into an SVG `viewBox` blanks the drawing entirely, so the last usable size
  // wins and a zero measurement is dropped on the floor.
  if (roundedWidth <= 0 || roundedHeight <= 0) return null;
  return { width: roundedWidth, height: roundedHeight };
}

/**
 * Measure one element and follow its later resizes.
 *
 * Returns `fallback` during the server render and on the first client render (there is
 * no layout to read yet), so the markup the server sent always matches the first client
 * render and hydration cannot mismatch; the first measurement lands right after mount.
 *
 * The observed element must get **both** of its dimensions from CSS (`width: 100%` plus
 * a fixed height, for example). If a consumer ever lets the measured result feed back
 * into the measured height, the observer re-triggers itself and the size oscillates -
 * browsers report that as "ResizeObserver loop completed with undelivered notifications".
 *
 * @param ref Element to observe. `null` (unmounted) keeps the fallback.
 * @param fallback Size used before the first measurement and when measuring fails.
 * @returns The last usable CSS-pixel size, rounded.
 */
export function useElementSize(
  ref: RefObject<HTMLElement | SVGSVGElement | null>,
  fallback: ElementSize,
): ElementSize {
  const [width, setWidth] = useState(fallback.width);
  const [height, setHeight] = useState(fallback.height);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;

    const commit = (nextWidth: number, nextHeight: number): void => {
      const measured = toUsableSize(nextWidth, nextHeight);
      if (!measured) return;
      // Two number primitives rather than one object: React bails out of the render when
      // the value is identical, so an unchanged measurement cannot feed a new one.
      setWidth((previous) => (previous === measured.width ? previous : measured.width));
      setHeight((previous) => (previous === measured.height ? previous : measured.height));
    };

    // The observer's first callback lands one frame later; measure once now so the
    // chart is correct in the paint that follows mount.
    const rect = element.getBoundingClientRect();
    commit(rect.width, rect.height);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      commit(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [ref]);

  return { width, height };
}
