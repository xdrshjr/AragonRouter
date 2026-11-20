'use client';

import { useEffect, useState } from 'react';
import { getAgentInboxCount, type InboxCount } from '@/components/console/api';

/** Dispatched on `window` after the inbox changed (accept, reject, edit, import). */
export const AGENT_INBOX_CHANGED_EVENT = 'aragon:agent-inbox-changed';

/** Visible pages refresh at this pace; hidden pages never poll. */
export const INBOX_COUNT_REFRESH_MS = 5 * 60_000;

export function notifyAgentInboxChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(AGENT_INBOX_CHANGED_EVENT));
}

/** The browser pieces the watcher touches, so it can run (and be tested) without React. */
export interface InboxWatchEnvironment {
  win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'setInterval' | 'clearInterval'>;
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  fetchCount: (signal: AbortSignal) => Promise<InboxCount>;
}

/**
 * Keep `onCount` current: once at start, when the tab becomes visible, when the inbox
 * changed and every five minutes while visible. Failures are silent (0 = no badge).
 * Returns the function that stops everything.
 */
export function watchInboxCount(
  environment: InboxWatchEnvironment,
  onCount: (count: number) => void,
): () => void {
  const { win, doc, fetchCount } = environment;
  const controller = new AbortController();
  const refresh = (): void => {
    fetchCount(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) onCount(result.available ? result.count : 0);
      })
      .catch(() => {
        if (!controller.signal.aborted) onCount(0);
      });
  };
  const onVisibilityChange = (): void => {
    if (doc.visibilityState !== 'hidden') refresh();
  };
  const timer = win.setInterval(onVisibilityChange, INBOX_COUNT_REFRESH_MS);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  win.addEventListener(AGENT_INBOX_CHANGED_EVENT, refresh);
  refresh();
  return () => {
    controller.abort();
    win.clearInterval(timer);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    win.removeEventListener(AGENT_INBOX_CHANGED_EVENT, refresh);
  };
}

/** One shared watcher serves every mounted sidebar (the rail and the drawer both mount). */
const subscribers = new Set<(count: number) => void>();
let stopWatching: (() => void) | null = null;
let lastCount = 0;

function subscribe(listener: (count: number) => void): () => void {
  subscribers.add(listener);
  listener(lastCount);
  if (!stopWatching) {
    const environment = { win: window, doc: document, fetchCount: getAgentInboxCount };
    stopWatching = watchInboxCount(environment, (count) => {
      lastCount = count;
      subscribers.forEach((notify) => notify(count));
    });
  }
  return () => {
    subscribers.delete(listener);
    if (subscribers.size > 0 || !stopWatching) return;
    stopWatching();
    stopWatching = null;
    lastCount = 0;
  };
}

/**
 * The number behind the sidebar badge: 0 when the Agent layer is not available to the member
 * or the request failed. Guests (`enabled = false`) never send a request.
 */
export function useAgentInboxCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return undefined;
    }
    return subscribe(setCount);
  }, [enabled]);
  return count;
}
