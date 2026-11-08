import { describe, expect, it } from 'vitest';
import {
  INITIAL_SORT,
  INITIAL_VIEW,
  ariaSortOf,
  mergePoolUrl,
  nextSort,
  parsePoolUrl,
  restoredPageSize,
  serializePoolUrl,
  type PoolView,
} from '@/components/console/providers/credential-pool-state';
import { selectRange } from '@/components/console/providers/pool-selection';
import { buildCredentialsQuery } from '@/components/console/api';

function view(overrides: Partial<PoolView> = {}): PoolView {
  return { ...INITIAL_VIEW, ...overrides };
}

describe('pool URL state (AC2-12)', () => {
  it('writes nothing for the default view', () => {
    expect(serializePoolUrl(INITIAL_VIEW)).toBe('');
  });

  it('round-trips filter, search, sort, order and page', () => {
    const original = view({
      filters: { search: 'team a', status: 'problem' },
      sort: { sort: 'latency', order: 'desc' },
      pages: 3,
    });
    const text = serializePoolUrl(original);
    expect(text).toBe('?status=problem&q=team+a&sort=latency&order=desc&page=3');
    expect(parsePoolUrl(new URLSearchParams(text))).toEqual(original);
  });

  it('accepts every status the gateway knows, including the new expiry filters', () => {
    for (const status of ['expiring', 'expired', 'cooling', 'attention', 'healthy']) {
      expect(parsePoolUrl(new URLSearchParams({ status })).filters.status).toBe(status);
    }
  });

  it('keeps `failed` in the whitelist, so one-click cleanup cannot widen to the pool', () => {
    // A value missing from CREDENTIAL_ALL_STATUS_FILTERS is read back as `all` without an
    // error, which would turn "delete the failed keys" into "delete every key".
    expect(parsePoolUrl(new URLSearchParams('status=failed')).filters.status).toBe('failed');
    const failedView = view({ filters: { search: '', status: 'failed' } });
    expect(serializePoolUrl(failedView)).toBe('?status=failed');
    expect(parsePoolUrl(new URLSearchParams(serializePoolUrl(failedView)))).toEqual(failedView);
  });

  it('falls back to the default for every invalid value', () => {
    const parsed = parsePoolUrl(
      new URLSearchParams('status=bogus&sort=password&order=sideways&page=-4&q=%20%20'),
    );
    expect(parsed).toEqual(INITIAL_VIEW);
    expect(parsePoolUrl(new URLSearchParams('page=abc')).pages).toBe(1);
    expect(parsePoolUrl(new URLSearchParams('page=999')).pages).toBe(10);
  });

  it('never lets the URL smuggle a long search into a request', () => {
    const long = 'x'.repeat(500);
    expect(parsePoolUrl(new URLSearchParams({ q: long })).filters.search).toHaveLength(100);
  });

  it('keeps parameters that are not the pool’s own when merging', () => {
    const merged = mergePoolUrl('?tab=keys&status=disabled&page=2', view({ pages: 1 }));
    expect(merged).toBe('?tab=keys');
    const withSort = mergePoolUrl('?tab=keys', view({ sort: { sort: 'label', order: 'asc' } }));
    expect(withSort).toBe('?tab=keys&sort=label');
  });

  it('asks for as many rows as were on screen when a link with page=N is opened', () => {
    expect(restoredPageSize(1)).toBe(50);
    expect(restoredPageSize(3)).toBe(150);
    expect(restoredPageSize(99)).toBe(500);
  });
});

describe('column sorting', () => {
  it('starts a new column ascending, flips it, then returns to priority', () => {
    const first = nextSort(INITIAL_SORT, 'label');
    expect(first).toEqual({ sort: 'label', order: 'asc' });
    const second = nextSort(first, 'label');
    expect(second).toEqual({ sort: 'label', order: 'desc' });
    expect(nextSort(second, 'label')).toEqual(INITIAL_SORT);
    expect(nextSort(second, 'health')).toEqual({ sort: 'health', order: 'asc' });
  });

  it('reports aria-sort only for the active column', () => {
    const current = { sort: 'latency', order: 'desc' } as const;
    expect(ariaSortOf(current, 'latency')).toBe('descending');
    expect(ariaSortOf(current, 'label')).toBe('none');
    expect(ariaSortOf({ sort: 'label', order: 'asc' }, 'label')).toBe('ascending');
  });

  it('sends sort, order and offset to the gateway, and nothing for the defaults', () => {
    expect(buildCredentialsQuery({ sort: 'priority', order: 'asc', offset: 0 })).toBe('');
    expect(buildCredentialsQuery({ sort: 'expires', order: 'desc', offset: 50, limit: 50 })).toBe(
      '?limit=50&sort=expires&order=desc&offset=50',
    );
  });
});

describe('Shift-click range selection', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'];

  it('selects everything between the anchor and the target, either direction', () => {
    expect(selectRange('b', 'd', rows)).toEqual(['b', 'c', 'd']);
    expect(selectRange('d', 'b', rows)).toEqual(['b', 'c', 'd']);
    expect(selectRange('c', 'c', rows)).toEqual(['c']);
  });

  it('degrades to a plain click without a usable anchor', () => {
    expect(selectRange(null, 'c', rows)).toEqual(['c']);
    expect(selectRange('gone', 'c', rows)).toEqual(['c']);
    expect(selectRange('a', 'zzz', rows)).toEqual([]);
  });
});
