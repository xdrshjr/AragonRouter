'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocSection } from '@/shared/api-docs/types';

function useReadingPosition(sections: readonly DocSection[], onActive: (id: string) => void) {
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<Element>();
    let observer: IntersectionObserver | null = null;
    const observeViewport = () => {
      observer?.disconnect();
      visible.clear();
      const height = window.innerHeight;
      const top = Math.min(100, Math.max(0, height - 1));
      // Vertical percentage margins also resolve against width, collapsing wide viewports.
      const bottom = Math.min(Math.round(height * 0.65), Math.max(0, height - top - 1));
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target);
          else visible.delete(entry.target);
        }
        const current = [...visible].sort((a, b) =>
          a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
        if (current) onActive(current.id);
      }, { rootMargin: `-${top}px 0px -${bottom}px 0px` });
      for (const section of sections) {
        const element = document.getElementById(section.id);
        if (element) observer.observe(element);
      }
    };
    observeViewport();
    window.addEventListener('resize', observeViewport);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', observeViewport);
    };
  }, [sections, onActive]);
}

/** Synchronize stable section IDs with history and the visible reading position. */
export function useDocLocation(sections: readonly DocSection[]) {
  const [activeSectionId, setActiveSectionId] = useState(sections[0]?.id ?? 'quickstart');
  const frame = useRef<number | null>(null);
  const cancelFocus = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  const focusSection = useCallback((id: string) => {
    cancelFocus();
    // Drawer restores its opener during effect cleanup; focus the heading afterwards.
    frame.current = requestAnimationFrame(() => {
      const element = document.getElementById(id);
      element?.scrollIntoView({ block: 'start', behavior: 'instant' });
      element?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      frame.current = null;
    });
  }, [cancelFocus]);
  const navigateToSection = useCallback((id: string) => {
    if (!sections.some((section) => section.id === id)) return;
    history.pushState(null, '', `#${id}`);
    setActiveSectionId(id);
    focusSection(id);
  }, [sections, focusSection]);
  useEffect(() => {
    const sync = () => {
      const id = window.location.hash.slice(1);
      const isKnown = sections.some((section) => section.id === id);
      cancelFocus();
      setActiveSectionId(isKnown ? id : sections[0]?.id ?? 'quickstart');
      if (isKnown) focusSection(id);
    };
    sync();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
      cancelFocus();
    };
  }, [sections, focusSection, cancelFocus]);
  useReadingPosition(sections, setActiveSectionId);
  return { activeSectionId, navigateToSection };
}
