/**
 * AC-36 (RW-11): when two searches are sent in a row and the network answers them out of
 * order, the member sees the answer to the newest one. The guard is framework-free, so the
 * interleaving is driven with plain promises; the last case pins that the search hook uses it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createLatestRequestGuard } from '@/components/console/media/latest-request';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

interface Pending {
  resolve: (value: string) => void;
}

/** A fetch stand-in that answers when told to, and rejects like `fetch` when aborted. */
function slowFetch(label: string, signal: AbortSignal, pending: Pending[]): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    pending.push({ resolve: (value) => resolve(`${label}:${value}`) });
    signal.addEventListener('abort', () => {
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    });
  });
}

describe('the latest-request guard', () => {
  it('marks only the newest of two requests as current', () => {
    const guard = createLatestRequestGuard();
    const first = guard.begin();
    expect(first.isCurrent()).toBe(true);

    const second = guard.begin();

    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(true);
  });

  it('aborts the superseded request so the browser stops waiting for it', () => {
    const guard = createLatestRequestGuard();
    const first = guard.begin();
    const second = guard.begin();

    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
  });

  it('shows the newest query when the answers arrive in the opposite order', async () => {
    const guard = createLatestRequestGuard();
    const pending: Pending[] = [];
    const shown: string[] = [];
    const search = async (label: string): Promise<void> => {
      const attempt = guard.begin();
      try {
        const answer = await slowFetch(label, attempt.signal, pending);
        if (attempt.isCurrent()) shown.push(answer);
      } catch {
        // A superseded request fails with an abort; the newest one is what the member sees.
      }
    };

    const older = search('old query');
    const newer = search('new query');
    pending[1]?.resolve('results');
    pending[0]?.resolve('results');
    await Promise.all([older, newer]);

    expect(shown).toEqual(['new query:results']);
  });

  it('drops an answer that was already on its way when the next request began', async () => {
    const guard = createLatestRequestGuard();
    const first = guard.begin();
    const answered = Promise.resolve('late answer');

    guard.begin();

    expect(first.isCurrent()).toBe(false);
    await expect(answered).resolves.toBe('late answer');
  });

  it('cancels the current request when the owner goes away', () => {
    const guard = createLatestRequestGuard();
    const current = guard.begin();

    guard.cancel();

    expect(current.isCurrent()).toBe(false);
    expect(current.signal.aborted).toBe(true);
  });

  it('is wired into the search hook: the signal is sent and a stale page is dropped', () => {
    const hook = readFileSync(join(SRC, 'components/console/media/use-search-run.ts'), 'utf8');
    expect(hook).toContain('latest.begin()');
    expect(hook).toContain('searchMedia(kind, request, attempt.signal)');
    expect(hook).toContain('attempt.isCurrent()');
    expect(hook).toMatch(/latest\.cancel\(\)/);
  });

  it('is told when the kind changes, so no answer returns for a filter that is gone', () => {
    const tab = readFileSync(join(SRC, 'components/console/media/use-search-tab.ts'), 'utf8');
    const changeKind = tab.slice(tab.indexOf('changeKind: (next)'), tab.indexOf('changeQuery: (query)'));
    expect(changeKind).toContain('context.cancelPending()');
    expect(changeKind.indexOf('cancelPending')).toBeLessThan(changeKind.indexOf('kindRef.current'));
  });
});
