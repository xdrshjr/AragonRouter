/**
 * The sidebar inbox badge (spec P2-9, AC-72): the pill itself, the watcher that feeds it and the
 * guarantees around it. No DOM in this suite, so the watcher runs against a hand-made
 * environment and the pill is rendered to static markup.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavCountBadge } from '@/components/console/NavCountBadge';
import {
  AGENT_INBOX_CHANGED_EVENT,
  INBOX_COUNT_REFRESH_MS,
  watchInboxCount,
  type InboxWatchEnvironment,
} from '@/components/console/me/use-agent-inbox-count';
import { en, renderZh } from '../ui/support/i18n';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

type Listener = () => void;

function fakeEnvironment(fetchCount: InboxWatchEnvironment['fetchCount']) {
  const winListeners = new Map<string, Listener>();
  const docListeners = new Map<string, Listener>();
  let tick: Listener | null = null;
  let cleared = false;
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (name: string, fn: Listener) => void docListeners.set(name, fn),
    removeEventListener: (name: string) => void docListeners.delete(name),
  };
  const win = {
    addEventListener: (name: string, fn: Listener) => void winListeners.set(name, fn),
    removeEventListener: (name: string) => void winListeners.delete(name),
    setInterval: ((fn: Listener, ms: number) => {
      tick = fn;
      expect(ms).toBe(INBOX_COUNT_REFRESH_MS);
      return 7;
    }) as unknown as Window['setInterval'],
    clearInterval: (() => {
      cleared = true;
    }) as Window['clearInterval'],
  };
  const environment = { win, doc, fetchCount } as unknown as InboxWatchEnvironment;
  return {
    environment,
    doc,
    emit: (name: string) => winListeners.get(name)?.(),
    show: () => docListeners.get('visibilitychange')?.(),
    tick: () => tick?.(),
    listeners: () => winListeners.size + docListeners.size,
    wasCleared: () => cleared,
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.restoreAllMocks());

describe('the badge pill', () => {
  it('shows the number with a localized label, and 99+ above 99', () => {
    const html = renderToStaticMarkup(<NavCountBadge count={7} />);
    expect(html).toContain('>7<');
    expect(html).toContain(`aria-label="${en('shell.inbox.waiting', { count: 7 })}"`);
    expect(renderToStaticMarkup(<NavCountBadge count={99} />)).toContain('>99<');
    expect(renderToStaticMarkup(<NavCountBadge count={100} />)).toContain('>99+<');
    expect(renderToStaticMarkup(<NavCountBadge count={4210} />)).toContain('>99+<');
  });

  it('renders nothing for zero and says it in Chinese', () => {
    expect(renderToStaticMarkup(<NavCountBadge count={0} />)).toBe('');
    const html = renderZh(<NavCountBadge count={3} />);
    expect(html).toContain('3 项待确认');
  });
});

describe('the watcher', () => {
  it('fetches once at start and reports the count', async () => {
    const fetchCount = vi.fn().mockResolvedValue({ available: true, count: 4 });
    const counts: number[] = [];
    const env = fakeEnvironment(fetchCount);
    watchInboxCount(env.environment, (count) => counts.push(count));
    await settle();
    expect(fetchCount).toHaveBeenCalledTimes(1);
    expect(counts).toEqual([4]);
  });

  it('reports zero when the layer is unavailable', async () => {
    const env = fakeEnvironment(vi.fn().mockResolvedValue({ available: false, count: 9 }));
    const counts: number[] = [];
    watchInboxCount(env.environment, (count) => counts.push(count));
    await settle();
    expect(counts).toEqual([0]);
  });

  it('refetches when the inbox changed and when the tab becomes visible again', async () => {
    const fetchCount = vi.fn().mockResolvedValue({ available: true, count: 1 });
    const env = fakeEnvironment(fetchCount);
    watchInboxCount(env.environment, () => undefined);
    env.emit(AGENT_INBOX_CHANGED_EVENT);
    env.show();
    await settle();
    expect(fetchCount).toHaveBeenCalledTimes(3);
  });

  it('does not poll while the page is hidden, and polls on the timer when visible', async () => {
    const fetchCount = vi.fn().mockResolvedValue({ available: true, count: 1 });
    const env = fakeEnvironment(fetchCount);
    watchInboxCount(env.environment, () => undefined);
    await settle();
    env.doc.visibilityState = 'hidden';
    env.tick();
    env.show();
    await settle();
    expect(fetchCount).toHaveBeenCalledTimes(1);
    env.doc.visibilityState = 'visible';
    env.tick();
    await settle();
    expect(fetchCount).toHaveBeenCalledTimes(2);
  });

  it('fails silently: a rejected request leaves no badge and throws nothing', async () => {
    const env = fakeEnvironment(vi.fn().mockRejectedValue(new Error('offline')));
    const counts: number[] = [];
    watchInboxCount(env.environment, (count) => counts.push(count));
    await settle();
    expect(counts).toEqual([0]);
  });

  it('stops listening and ignores a late answer after cleanup', async () => {
    let resolveLate: (value: { available: boolean; count: number }) => void = () => undefined;
    const late = new Promise<{ available: boolean; count: number }>((resolve) => {
      resolveLate = resolve;
    });
    const env = fakeEnvironment(() => late);
    const counts: number[] = [];
    const stop = watchInboxCount(env.environment, (count) => counts.push(count));
    expect(env.listeners()).toBe(2);
    stop();
    expect(env.listeners()).toBe(0);
    expect(env.wasCleared()).toBe(true);
    resolveLate({ available: true, count: 5 });
    await settle();
    expect(counts).toEqual([]);
  });
});

describe('wiring', () => {
  const read = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');

  it('sends no request for a guest and leaves the session probe alone', () => {
    const sidebar = read('components/console/Sidebar.tsx');
    expect(sidebar).toContain('useAgentInboxCount(auth.user !== null)');
    expect(read('components/console/me/use-agent-inbox-count.ts')).toContain('if (!enabled)');
    expect(read('app/api/auth/session/route.ts')).not.toContain('inbox');
  });

  it('is announced by the inbox tab after every change', () => {
    expect(read('components/console/agent/InboxTab.tsx')).toContain('notifyAgentInboxChanged()');
  });
});
