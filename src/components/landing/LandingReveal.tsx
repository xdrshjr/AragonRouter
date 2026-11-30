'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useLandingEntrance } from '@/components/landing/use-landing-motion';
import { REVEAL_MS } from '@/components/landing/landing-motion';
import { cn } from '@/components/ui/cn';

interface LandingRevealProps {
  /** Server-rendered children, passed through the client boundary untouched. */
  children: ReactNode;
  className?: string;
  /** Milliseconds to wait after entering the viewport; a grid staggers its cards with it. */
  delay?: number;
}

type RevealState = 'static' | 'armed' | 'shown' | 'done';

/**
 * Fades and lifts its children in the first time they scroll into view.
 *
 * The server renders `data-reveal="static"`, which has no styling at all: without JavaScript,
 * on an old browser, under reduced motion, and for anything already on screen, this component is
 * a plain `<div>` around visible content. Only an element that starts below the fold is ever
 * `armed` (hidden), and only until it enters the viewport.
 *
 * The state is derived from three booleans and nothing else - do not add a fourth. `done` exists
 * so the transition's `will-change` is dropped once it has played.
 */
export function LandingReveal({ children, className, delay = 0 }: LandingRevealProps): ReactNode {
  const { host, armed, entered } = useLandingEntrance();
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!entered) return;
    const timer = window.setTimeout(() => setSettled(true), REVEAL_MS + delay);
    return () => window.clearTimeout(timer);
  }, [entered, delay]);

  const state: RevealState = !armed ? 'static' : !entered ? 'armed' : settled ? 'done' : 'shown';

  return (
    <div
      ref={host}
      data-reveal={state}
      className={cn('landing-reveal', className)}
      style={{ '--reveal-delay': `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}
