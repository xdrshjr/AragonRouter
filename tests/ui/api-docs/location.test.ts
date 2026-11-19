import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDocLocation } from '@/components/console/docs/use-doc-location';
import { getApiDocSections } from '@/shared/api-docs/catalog';
import { installHeadlessDom, renderHeadless, type HookHost } from '../media/support/hook-host';

interface SectionElement {
  id: string;
  top: number;
  scrollIntoView: ReturnType<typeof vi.fn>;
  querySelector: () => { focus: ReturnType<typeof vi.fn> };
  getBoundingClientRect: () => { top: number };
}

interface ObserverProbe {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit;
  disconnect: ReturnType<typeof vi.fn>;
}

describe('documentation reading location', () => {
  let restoreDom: () => Promise<void>;
  let host: HookHost<ReturnType<typeof useDocLocation>> | null;
  let events: EventTarget;
  let observers: ObserverProbe[];
  let sections: Map<string, SectionElement>;
  let frames: Map<number, FrameRequestCallback>;
  let nextFrame: number;

  beforeAll(() => { restoreDom = installHeadlessDom(); });
  afterAll(async () => { await restoreDom(); });
  beforeEach(() => {
    host = null;
    events = new EventTarget();
    observers = [];
    frames = new Map();
    nextFrame = 0;
    sections = new Map(getApiDocSections().map(({ id }) => {
      const heading = { focus: vi.fn() };
      const element: SectionElement = { id, top: 0, scrollIntoView: vi.fn(),
        querySelector: () => heading, getBoundingClientRect: () => ({ top: element.top }) };
      return [id, element];
    }));
    Object.assign(window, { innerWidth: 1440, innerHeight: 900, location: { hash: '' },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events) });
    Object.assign(window.document, { getElementById: (id: string) => sections.get(id) ?? null });
    vi.stubGlobal('document', window.document);
    vi.stubGlobal('history', { pushState: (_state: unknown, _unused: string, hash: string) => {
      window.location.hash = hash;
    } });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
    vi.stubGlobal('IntersectionObserver', class {
      disconnect = vi.fn();
      observe = vi.fn();
      constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
        observers.push({ callback, options, disconnect: this.disconnect });
      }
    });
  });
  afterEach(() => { host?.unmount(); vi.unstubAllGlobals(); });

  function mount(): void { host = renderHeadless(() => useDocLocation(getApiDocSections())); }

  function emit(entries: { id: string; isIntersecting: boolean; top: number }[]): void {
    const observer = observers.at(-1)!;
    const changes = entries.map(({ id, isIntersecting, top }) => {
      const target = sections.get(id)!;
      target.top = top;
      return { target, isIntersecting, boundingClientRect: { top } };
    });
    host!.act(() => observer.callback(changes as unknown as IntersectionObserverEntry[],
      {} as IntersectionObserver));
  }

  it.each([[1440, 900], [1280, 800]])('keeps a visible reading zone at %i by %i',
    (width, height) => {
      Object.assign(window, { innerWidth: width, innerHeight: height });
      mount();
      const margins = observers[0]!.options.rootMargin!.split(' ');
      const pixels = (value: string) => parseFloat(value) * (value.endsWith('%') ? width / 100 : 1);
      // IntersectionObserver percentages on every side resolve against the root width.
      expect(height + pixels(margins[0]!) + pixels(margins[2]!)).toBeGreaterThan(0);
    });

  it('rebuilds its reading zone after viewport resize and removes the listener on unmount', () => {
    mount();
    const original = observers[0]!;
    Object.assign(window, { innerHeight: 500 });
    host!.act(() => { events.dispatchEvent(new Event('resize')); });
    expect(original.disconnect).toHaveBeenCalledOnce();
    expect(observers).toHaveLength(2);
    expect(observers[1]!.options.rootMargin).not.toBe(original.options.rootMargin);
    host!.unmount();
    expect(observers[1]!.disconnect).toHaveBeenCalledOnce();
    events.dispatchEvent(new Event('resize'));
    expect(observers).toHaveLength(2);
  });

  it('keeps the section covering the reading-zone top until it leaves', () => {
    mount();
    emit([{ id: 'quickstart', isIntersecting: true, top: 0 },
      { id: 'authentication', isIntersecting: false, top: 400 }]);
    sections.get('quickstart')!.top = -200;
    emit([{ id: 'authentication', isIntersecting: true, top: 200 }]);
    expect(host!.current.activeSectionId).toBe('quickstart');
    emit([{ id: 'quickstart', isIntersecting: false, top: -500 }]);
    expect(host!.current.activeSectionId).toBe('authentication');
  });

  it.each(['', '#missing'])('restores the default selection for history hash %j without IO',
    (hash) => {
      vi.stubGlobal('IntersectionObserver', undefined);
      mount();
      host!.act(() => host!.current.navigateToSection('ai-video'));
      for (const callback of frames.values()) callback(0);
      frames.clear();
      const scrolls = sections.get('quickstart')!.scrollIntoView;
      window.location.hash = hash;
      host!.act(() => { events.dispatchEvent(new Event('popstate')); });
      expect(host!.current.activeSectionId).toBe('quickstart');
      expect(scrolls).not.toHaveBeenCalled();
      expect(frames.size).toBe(0);
    });

  it('does not jump for an initial unknown hash and cancels a pending focus on unmount', () => {
    window.location.hash = '#missing';
    mount();
    expect(host!.current.activeSectionId).toBe('quickstart');
    expect(frames.size).toBe(0);
    host!.act(() => host!.current.navigateToSection('ai-video'));
    expect(frames.size).toBe(1);
    host!.unmount();
    expect(frames.size).toBe(0);
  });
});
