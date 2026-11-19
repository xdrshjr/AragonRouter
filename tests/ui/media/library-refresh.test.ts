/**
 * W3-6 e item 1 (D-36): the library keeps what the member has loaded when the Studio asks for a
 * refresh (after a save or a spend), and its picture viewer follows the asset, not a position.
 *
 * The pure rules are asserted on their own; the paged list is then driven for real (real React
 * state, effects and reducer) with a scripted page loader, so "no spinner, no lost pages" is
 * observed on the renders the member would see rather than on a helper's return value.
 */

import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  isRefreshOnly,
  mergeRefreshedFirstPage,
  type RestartKeys,
} from '@/components/console/media/merge-refresh';
import { indexOfAsset } from '@/components/console/media/studio-state';
import {
  usePagedList,
  type PagedListState,
  type PagedPage,
} from '@/components/console/media/use-paged-list';
import { installHeadlessDom, renderHeadless, until, type HookHost } from './support/hook-host';

interface Entry {
  id: string;
  status?: string;
}

const entries = (...ids: string[]): Entry[] => ids.map((id) => ({ id }));
const idsOf = (items: readonly Entry[]): string[] => items.map((entry) => entry.id);

describe('merging a refreshed first page into what is already loaded', () => {
  it('puts new entries in front and keeps the older pages with their cursor', () => {
    const merged = mergeRefreshedFirstPage(
      { items: entries('b', 'c', 'd', 'e'), cursor: 'older' },
      { data: entries('a', 'b', 'c'), nextCursor: 'after-c' },
    );

    expect(idsOf(merged.items)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(merged.cursor).toBe('older');
  });

  it('shows the fresh version of an entry that is on both sides', () => {
    const merged = mergeRefreshedFirstPage(
      { items: [{ id: 'job', status: 'running' }], cursor: null },
      { data: [{ id: 'job', status: 'succeeded' }], nextCursor: null },
    );

    expect(merged.items).toEqual([{ id: 'job', status: 'succeeded' }]);
  });

  it('takes the page cursor when the page covers everything that was loaded', () => {
    const merged = mergeRefreshedFirstPage(
      { items: entries('a', 'b'), cursor: null },
      { data: entries('a', 'b', 'c'), nextCursor: 'more-after-c' },
    );

    expect(merged.cursor).toBe('more-after-c');
  });

  it('keeps an exhausted list exhausted when its older entries lie beyond the page', () => {
    const merged = mergeRefreshedFirstPage(
      { items: entries('a', 'b', 'c', 'd'), cursor: null },
      { data: entries('n', 'a', 'b'), nextCursor: 'after-b' },
    );

    expect(idsOf(merged.items)).toEqual(['n', 'a', 'b', 'c', 'd']);
    expect(merged.cursor).toBeNull();
  });

  it('is simply the page when nothing was loaded yet', () => {
    const merged = mergeRefreshedFirstPage(
      { items: [], cursor: null },
      { data: entries('a'), nextCursor: 'next' },
    );

    expect(idsOf(merged.items)).toEqual(['a']);
    expect(merged.cursor).toBe('next');
  });
});

describe('telling a refresh from a restart', () => {
  const base: RestartKeys = { filter: ['all'], nonce: 0, refreshKey: 3 };

  it('treats a new refresh key alone as a quiet refresh', () => {
    expect(isRefreshOnly(base, { ...base, refreshKey: 4 })).toBe(true);
  });

  it('restarts when the filter changes, even if the refresh key moved too', () => {
    expect(isRefreshOnly(base, { ...base, filter: ['image'], refreshKey: 4 })).toBe(false);
  });

  it('restarts when the member presses the refresh button', () => {
    expect(isRefreshOnly(base, { ...base, nonce: 1, refreshKey: 4 })).toBe(false);
  });

  it('restarts on the very first load and when nothing changed', () => {
    expect(isRefreshOnly(null, base)).toBe(false);
    expect(isRefreshOnly(base, { ...base })).toBe(false);
  });
});

describe('the viewer follows the asset by id', () => {
  it('moves with the asset when a newer one is merged in front of it', () => {
    expect(indexOfAsset(entries('a', 'b'), 'b')).toBe(1);
    expect(indexOfAsset(entries('new', 'a', 'b'), 'b')).toBe(2);
  });

  it('is closed once the asset is gone instead of showing another one', () => {
    expect(indexOfAsset(entries('a', 'c'), 'b')).toBeNull();
  });

  it('is closed when no asset was chosen', () => {
    expect(indexOfAsset(entries('a'), null)).toBeNull();
  });
});

interface Render {
  isLoading: boolean;
  ids: string[];
}

interface ListProbe {
  list: PagedListState<Entry>;
  refresh: () => void;
  changeFilter: (filter: string) => void;
}

/** Pages by `filter` and cursor (`first` for none); the loader records what it was asked. */
class ScriptedPages {
  readonly calls: string[] = [];
  readonly renders: Render[] = [];
  private readonly pages = new Map<string, PagedPage<Entry>>();

  set(filter: string, cursor: string, page: PagedPage<Entry>): void {
    this.pages.set(`${filter}|${cursor}`, page);
  }

  load(filter: string, cursor: string | null): Promise<PagedPage<Entry>> {
    const key = `${filter}|${cursor ?? 'first'}`;
    this.calls.push(key);
    const page = this.pages.get(key);
    if (page === undefined) return Promise.reject(new Error(`no page scripted for ${key}`));
    return Promise.resolve(page);
  }
}

describe('the paged list on a refresh key', () => {
  let restoreDom: () => Promise<void>;
  let host: HookHost<ListProbe> | null = null;

  beforeAll(() => {
    restoreDom = installHeadlessDom();
  });
  afterAll(() => restoreDom());
  afterEach(() => {
    host?.unmount();
    host = null;
  });

  function mount(script: ScriptedPages): HookHost<ListProbe> {
    host = renderHeadless(() => {
      const [filter, setFilter] = useState('all');
      const [refreshKey, setRefreshKey] = useState(0);
      const load = (cursor: string | null): Promise<PagedPage<Entry>> => script.load(filter, cursor);
      const list = usePagedList<Entry>(load, [filter], refreshKey);
      script.renders.push({ isLoading: list.isLoading, ids: idsOf(list.items) });
      return {
        list,
        refresh: () => setRefreshKey((current) => current + 1),
        changeFilter: setFilter,
      };
    });
    return host;
  }

  const ids = (): string[] => idsOf(host?.current.list.items ?? []);

  async function loadFirstAndSecondPage(script: ScriptedPages): Promise<HookHost<ListProbe>> {
    script.set('all', 'first', { data: entries('d3', 'd2'), nextCursor: 'p2' });
    script.set('all', 'p2', { data: entries('d1'), nextCursor: null });
    const mounted = mount(script);
    await until(() => ids().length === 2, 'the first page');
    mounted.act(() => mounted.current.list.loadMore());
    await until(() => ids().length === 3, 'the second page');
    return mounted;
  }

  it('keeps the pages the member loaded and never shows a spinner for the refresh', async () => {
    const script = new ScriptedPages();
    const mounted = await loadFirstAndSecondPage(script);
    script.set('all', 'first', { data: entries('d4', 'd3'), nextCursor: 'p2-moved' });
    const before = script.renders.length;

    mounted.act(() => mounted.current.refresh());
    await until(() => ids().includes('d4'), 'the refreshed first page');

    expect(ids()).toEqual(['d4', 'd3', 'd2', 'd1']);
    const during = script.renders.slice(before);
    expect(during.length).toBeGreaterThan(0);
    for (const render of during) {
      expect(render.isLoading).toBe(false);
      expect(render.ids.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps "load more" pointed at the older pages after a refresh', async () => {
    const script = new ScriptedPages();
    script.set('all', 'first', { data: entries('b', 'a'), nextCursor: 'older' });
    script.set('all', 'older', { data: entries('z'), nextCursor: null });
    const mounted = mount(script);
    await until(() => ids().length === 2, 'the first page');
    script.set('all', 'first', { data: entries('n', 'b'), nextCursor: 'moved' });

    mounted.act(() => mounted.current.refresh());
    await until(() => ids().includes('n'), 'the refreshed first page');
    mounted.act(() => mounted.current.list.loadMore());
    await until(() => ids().includes('z'), 'the older page');

    expect(mounted.current.list.hasMore).toBe(false);
    expect(script.calls.filter((call) => call === 'all|older')).toHaveLength(1);
    expect(ids()).toEqual(['n', 'b', 'a', 'z']);
  });

  it('still starts over from the first page when the filter changes', async () => {
    const script = new ScriptedPages();
    const mounted = await loadFirstAndSecondPage(script);
    script.set('image', 'first', { data: entries('i1'), nextCursor: null });

    mounted.act(() => mounted.current.changeFilter('image'));
    await until(() => ids().length === 1, 'the filtered first page');

    expect(ids()).toEqual(['i1']);
  });

  it('does not mix the old filter into a refresh that lands during a filter change', async () => {
    const script = new ScriptedPages();
    const mounted = await loadFirstAndSecondPage(script);
    script.set('image', 'first', { data: entries('i1'), nextCursor: null });

    mounted.act(() => {
      mounted.current.changeFilter('image');
    });
    mounted.act(() => mounted.current.refresh());
    await until(() => !mounted.current.list.isLoading, 'the filtered page');

    expect(ids()).toEqual(['i1']);
  });
});
