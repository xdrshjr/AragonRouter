'use client';

import { useEffect, useState } from 'react';

/** Relative times ("3 min ago", "resumes in 2m") are refreshed at this cadence. */
export const CLOCK_TICK_MS = 30_000;

/**
 * A wall clock the caller passes down instead of reading `Date.now()` while rendering.
 *
 * Rendering must be a pure function of props and state: a component that calls
 * `Date.now()` produces different output on the server and in the browser, and the same
 * panel rendered twice a second apart cannot be asserted in a test. So the clock is read
 * once when the component mounts and then on a timer, and every relative-time formatter
 * takes it as an argument.
 *
 * This is the shell's single clock: panels import it rather than starting their own timer.
 */
export function useNow(intervalMs: number = CLOCK_TICK_MS): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);

  return now;
}
