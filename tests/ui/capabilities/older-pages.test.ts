/**
 * AC-36 (RW-11): the "load older" tail of an admin feed. A page requested for a list that has
 * since changed must never land on the new list, a failure must be reported, and a double
 * click must not request the same page twice. The loader is framework-free, so the ordering is
 * driven with plain promises.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/components/console/api';
import {
  createOlderPagesLoader,
  type CursorPage,
  type OlderPagesState,
} from '@/components/console/capabilities/older-pages';

interface Request {
  cursor: string;
  signal: AbortSignal;
  resolve: (page: CursorPage<string>) => void;
  reject: (cause: unknown) => void;
}

function setup() {
  const requests: Request[] = [];
  const states: Array<OlderPagesState<string>> = [];
  const onFailure = vi.fn();
  const loader = createOlderPagesLoader<string>({
    fetchPage: (cursor, signal) =>
      new Promise<CursorPage<string>>((resolve, reject) => {
        requests.push({ cursor, signal, resolve, reject });
      }),
    onChange: (state) => states.push(state),
    onFailure,
  });
  const last = (): OlderPagesState<string> => {
    const state = states[states.length - 1];
    if (!state) throw new Error('the loader has published nothing yet');
    return state;
  };
  return { loader, requests, states, onFailure, last };
}

describe('the older pages of a feed', () => {
  it('appends each page after the first and follows the cursor to the end', async () => {
    const { loader, requests, last } = setup();
    loader.reset('c1');

    const first = loader.loadMore();
    requests[0]?.resolve({ data: ['a', 'b'], nextCursor: 'c2' });
    await first;
    const second = loader.loadMore();
    requests[1]?.resolve({ data: ['c'], nextCursor: null });
    await second;

    expect(requests.map((request) => request.cursor)).toEqual(['c1', 'c2']);
    expect(last()).toEqual({ rows: ['a', 'b', 'c'], cursor: null, isLoading: false });
  });

  it('does nothing without a cursor', async () => {
    const { loader, requests } = setup();
    loader.reset(null);

    await loader.loadMore();

    expect(requests).toEqual([]);
  });

  it('asks only once for a double click while a page is in flight', async () => {
    const { loader, requests, last } = setup();
    loader.reset('c1');

    const first = loader.loadMore();
    void loader.loadMore();
    expect(requests).toHaveLength(1);
    expect(last().isLoading).toBe(true);
    requests[0]?.resolve({ data: ['a'], nextCursor: null });
    await first;

    expect(last()).toEqual({ rows: ['a'], cursor: null, isLoading: false });
  });

  it('drops a page that was in flight when the filter changed, and aborts its request', async () => {
    const { loader, requests, last } = setup();
    loader.reset('old-cursor');
    const stale = loader.loadMore();

    loader.reset('new-cursor');
    requests[0]?.resolve({ data: ['stale row'], nextCursor: 'old-next' });
    await stale;

    expect(requests[0]?.signal.aborted).toBe(true);
    expect(last()).toEqual({ rows: [], cursor: 'new-cursor', isLoading: false });
  });

  it('lets the new list load its own older page after a reset that cut a request short', async () => {
    const { loader, requests, last } = setup();
    loader.reset('old-cursor');
    void loader.loadMore();
    loader.reset('new-cursor');

    const fresh = loader.loadMore();
    requests[1]?.resolve({ data: ['fresh row'], nextCursor: null });
    await fresh;

    expect(requests.map((request) => request.cursor)).toEqual(['old-cursor', 'new-cursor']);
    expect(last().rows).toEqual(['fresh row']);
  });

  it('reports a failed request once, keeps the cursor and lets the user try again', async () => {
    const { loader, requests, onFailure, last } = setup();
    loader.reset('c1');

    const failing = loader.loadMore();
    const failure = new ApiError('server down', 500);
    requests[0]?.reject(failure);
    await failing;

    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith(failure);
    expect(last()).toEqual({ rows: [], cursor: 'c1', isLoading: false });

    const retry = loader.loadMore();
    requests[1]?.resolve({ data: ['a'], nextCursor: null });
    await retry;
    expect(last().rows).toEqual(['a']);
  });

  it('stays quiet about a failure of a request that was dropped, and about an abort', async () => {
    const { loader, requests, onFailure } = setup();
    loader.reset('c1');
    const dropped = loader.loadMore();
    loader.reset('c2');
    requests[0]?.reject(new ApiError('late failure', 500));
    await dropped;

    const aborted = loader.loadMore();
    requests[1]?.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await aborted;

    expect(onFailure).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after the owner went away', async () => {
    const { loader, requests, states } = setup();
    loader.reset('c1');
    const pending = loader.loadMore();
    const statesBefore = states.length;

    loader.dispose();
    requests[0]?.resolve({ data: ['late'], nextCursor: null });
    await pending;

    expect(requests[0]?.signal.aborted).toBe(true);
    expect(states).toHaveLength(statesBefore);
  });
});

describe('the hook that binds the loader to a feed', () => {
  const hook = readFileSync(
    join(
      fileURLToPath(new URL('../../../src/', import.meta.url)),
      'components/console/capabilities/use-older-pages.ts',
    ),
    'utf8',
  );

  it('starts the tail over on a new cursor, not on every reload of the first page', () => {
    // A feed that refreshes by itself (the jobs list while a job runs) hands over a new first
    // page object every few seconds; keyed on that object it emptied what the reader had
    // paged in. Keyed on the cursor, it only starts over when the pages no longer join up.
    expect(hook).toContain('loader.reset(isFirstPageStale ? null : firstCursor);');
    expect(hook).toContain('[loader, scopeKey, firstCursor, isFirstPageStale]');
    expect(hook).not.toMatch(/\[loader, scopeKey, firstPage\]/);
  });

  it('never continues the cursor of the previous scope under the new scope filters', () => {
    // After a filter change the query still shows its old first page until the new one
    // arrives; "load more" must not fire with that page's cursor and the new filters.
    expect(hook).toContain('const isFirstPageStale = firstScope.current.scopeKey !== scopeKey;');
  });
});
