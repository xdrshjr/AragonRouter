import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  COUNT_UP_MS,
  ENTRANCE_LINE_RATIO,
  ENTRANCE_ROOT_MARGIN,
  browserFrameClock,
  prefersReducedMotion,
  tween,
} from '@/components/landing/landing-motion';

/**
 * The two hooks the landing page's client islands share.
 *
 * This file carries no client directive of its own: it is only ever imported by the three
 * islands, so it follows them into the client bundle. It must not be imported by a server
 * component - the hooks do nothing there, and importing React state into the server tree is
 * how a page starts hydrating things it never needed. (The structural gate looks for the
 * directive as a literal string, which is why this sentence spells it out instead.)
 */

export interface LandingEntrance {
  /** Put it on the element to watch. */
  host: RefObject<HTMLDivElement | null>;
  /** True when the element was below the fold at hydration and is waiting to enter. */
  armed: boolean;
  /** True exactly once, when an `armed` element enters the viewport. Never true otherwise. */
  entered: boolean;
}

/**
 * Watches one element and reports, once, when it scrolls into view.
 *
 * Three things make it do nothing, and each is a promise the page makes:
 *
 *  - no element, or no `IntersectionObserver`: the page is being read without JavaScript or on
 *    an old browser, and the server-rendered content is simply visible;
 *  - reduced motion requested: nothing is ever hidden in order to be animated in;
 *  - already inside the viewport at hydration (above `ENTRANCE_LINE_RATIO`): content the visitor
 *    is looking at must not blink out and fade back.
 *
 * An element that passes all three is armed, observed, and the observer disconnects on its
 * first intersection - the entrance plays once per page load and never again.
 */
export function useLandingEntrance(): LandingEntrance {
  const host = useRef<HTMLDivElement | null>(null);
  const [armed, setArmed] = useState(false);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    if (prefersReducedMotion(window)) return;
    if (element.getBoundingClientRect().top <= window.innerHeight * ENTRANCE_LINE_RATIO) return;
    setArmed(true);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setEntered(true);
      },
      { rootMargin: ENTRANCE_ROOT_MARGIN, threshold: 0 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { host, armed, entered };
}

/**
 * While `running`, counts from 0 up to `target`; otherwise reports `target` itself.
 *
 * Each rising edge of `running` starts a fresh count, so a replay button can simply lower and
 * raise the flag. Under reduced motion the count is skipped and the target is reported at once.
 */
export function useCountUp(target: number, running: boolean): number {
  const [value, setValue] = useState(target);

  useEffect(() => {
    if (!running || prefersReducedMotion(window)) return;
    setValue(0);
    const cancel = tween({
      from: 0,
      to: target,
      durationMs: COUNT_UP_MS,
      clock: browserFrameClock,
      onUpdate: setValue,
    });
    return cancel;
  }, [running, target]);

  return running ? value : target;
}
