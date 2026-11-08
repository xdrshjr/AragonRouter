/**
 * The key workbench (`/console/providers/[id]`): state rules, row rendering, bulk bar,
 * test banner, the four list states and the role gate.
 *
 * The suite is server-rendered (no DOM), so interaction is covered where it is logic - the
 * reducer, the selection helpers, the scheduler rules - and rendering is covered through
 * the exported presentational pieces with props in hand.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AuthSnapshot } from '@/components/auth/auth-machine';
import { AuthProvider } from '@/components/auth/AuthProvider';
import { Checkbox } from '@/components/ui/Checkbox';
import { Progress, progressPercent } from '@/components/ui/Progress';
import { ToastProvider } from '@/components/ui/Toast';
import { CredentialTable } from '@/components/console/providers/CredentialTable';
import { PoolListBody } from '@/components/console/providers/PoolListCard';
import { PoolSummaryTiles, buildPoolTiles } from '@/components/console/providers/PoolSummaryTiles';
import { ProviderPoolPanel } from '@/components/console/providers/ProviderPoolPanel';
import { SelectionBar, type SelectionBarProps } from '@/components/console/providers/SelectionBar';
import {
  TestQueueBanner,
  describeQueueProgress,
} from '@/components/console/providers/TestQueueBanner';
import {
  INITIAL_POOL_STATE,
  matchingTotal,
  reducePool,
  type PoolListState,
} from '@/components/console/providers/credential-pool-state';
import {
  NO_SELECTION,
  addSelected,
  headerCheckboxState,
  removeSelected,
  shouldOfferSelectAllMatching,
  toggleSelected,
  wouldEmptyPool,
} from '@/components/console/providers/pool-selection';
import type { PoolController } from '@/components/console/providers/use-pool-controller';
import {
  applyActiveEvents,
  type QueueView,
} from '@/components/console/providers/use-credential-test-queue';
import { needsSequentialConfirmation } from '@/components/console/providers/use-test-runner';
import type {
  CredentialListPage,
  CredentialPublic,
  CredentialSummary,
  UserPublic,
} from '@/components/console/types';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const NOW = Date.parse('2025-06-01T12:00:00.000Z');

function cred(overrides: Partial<CredentialPublic> = {}): CredentialPublic {
  return {
    id: 'cred-1',
    providerId: 'prov-1',
    label: 'Key 001',
    maskedKey: 'sk-a…9fQz',
    enabled: true,
    health: 'ok',
    availability: 'available',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastStatus: 200,
    lastError: null,
    lastCheckedAt: '2025-06-01T11:56:00.000Z',
    lastCheckLatencyMs: 182,
    lastUsedAt: '2025-06-01T11:58:00.000Z',
    lastSuccessAt: '2025-06-01T11:58:00.000Z',
    lastFailureAt: null,
    successCount: 120,
    failureCount: 3,
    position: 0,
    note: null,
    expiresAt: null,
    expiry: 'none',
    rpmLimit: null,
    createdAt: '2025-05-01T00:00:00.000Z',
    updatedAt: '2025-06-01T11:58:00.000Z',
    ...overrides,
  };
}

const SUMMARY: CredentialSummary = {
  total: 312,
  enabled: 300,
  available: 280,
  cooling: 12,
  attention: 4,
  disabled: 12,
};

function page(
  data: CredentialPublic[],
  nextCursor: string | null = null,
  summary: CredentialSummary = SUMMARY,
): CredentialListPage {
  return { data, nextCursor, summary, total: null };
}

function ids(count: number, prefix = 'k'): string[] {
  return Array.from({ length: count }, (_unused, index) => `${prefix}${index + 1}`);
}

function many(count: number): CredentialPublic[] {
  return ids(count).map((id) => cred({ id, label: `Key ${id}` }));
}

describe('list reducer', () => {
  it('starts loading, fills from the first page and replaces it on a reload', () => {
    let state: PoolListState = INITIAL_POOL_STATE;
    expect(state.phase).toBe('loading');
    state = reducePool(state, { type: 'first-page-loaded', page: page(many(3), 'c1') });
    expect(state).toMatchObject({ phase: 'ready', nextCursor: 'c1', refreshing: false });
    expect(state.items).toHaveLength(3);
    state = reducePool(state, { type: 'first-page-requested' });
    expect(state.refreshing).toBe(true);
    expect(state.items).toHaveLength(3);
    state = reducePool(state, { type: 'first-page-loaded', page: page(many(1)) });
    expect(state.items).toHaveLength(1);
  });

  it('appends "Load more" pages without repeating a row a write shifted into the window', () => {
    let state = reducePool(INITIAL_POOL_STATE, {
      type: 'first-page-loaded',
      page: page(many(3), 'c1'),
    });
    state = reducePool(state, { type: 'more-requested' });
    expect(state.loadingMore).toBe(true);
    state = reducePool(state, {
      type: 'more-loaded',
      page: page([cred({ id: 'k3' }), cred({ id: 'k4' })], null),
    });
    expect(state.items.map((item) => item.id)).toEqual(['k1', 'k2', 'k3', 'k4']);
    expect(state).toMatchObject({ nextCursor: null, loadingMore: false });
  });

  it('keeps the rows on a failed "Load more" but shows an error for a failed first page', () => {
    const ready = reducePool(INITIAL_POOL_STATE, { type: 'first-page-loaded', page: page(many(2), 'c') });
    const more = reducePool(ready, { type: 'request-failed', message: 'boom', status: 500, append: true });
    expect(more.phase).toBe('ready');
    expect(more.items).toHaveLength(2);
    const first = reducePool(INITIAL_POOL_STATE, {
      type: 'request-failed',
      message: 'boom',
      status: 401,
      append: false,
    });
    expect(first).toMatchObject({ phase: 'error', errorMessage: 'boom', errorStatus: 401 });
  });

  it('patches, removes and re-counts without touching the other rows', () => {
    let state = reducePool(INITIAL_POOL_STATE, { type: 'first-page-loaded', page: page(many(3)) });
    state = reducePool(state, { type: 'patched', credentials: [cred({ id: 'k2', label: 'Renamed' })] });
    expect(state.items.map((item) => item.label)).toEqual(['Key k1', 'Renamed', 'Key k3']);
    state = reducePool(state, { type: 'removed', ids: new Set(['k1', 'k3']) });
    expect(state.items.map((item) => item.id)).toEqual(['k2']);
    state = reducePool(state, { type: 'summary-updated', summary: { ...SUMMARY, total: 1 } });
    expect(state.summary.total).toBe(1);
  });

  it('knows how many keys a view matches only when the counters can say', () => {
    expect(matchingTotal(SUMMARY, { search: '', status: 'all' })).toBe(312);
    expect(matchingTotal(SUMMARY, { search: '', status: 'enabled' })).toBe(300);
    expect(matchingTotal(SUMMARY, { search: '', status: 'disabled' })).toBe(12);
    expect(matchingTotal(SUMMARY, { search: '', status: 'healthy' })).toBe(280);
    expect(matchingTotal(SUMMARY, { search: '', status: 'cooling' })).toBe(12);
    expect(matchingTotal(SUMMARY, { search: '', status: 'attention' })).toBe(4);
    expect(matchingTotal(SUMMARY, { search: '', status: 'problem' })).toBeNull();
    expect(matchingTotal(SUMMARY, { search: 'team', status: 'all' })).toBeNull();
  });
});

describe('selection helpers', () => {
  it('uses Set semantics and returns the same set when nothing changed', () => {
    const one = toggleSelected(NO_SELECTION, 'a', true);
    expect([...one]).toEqual(['a']);
    expect(toggleSelected(one, 'a', true)).toBe(one);
    expect(toggleSelected(one, 'b', false)).toBe(one);
    expect(toggleSelected(one, 'a', false).size).toBe(0);
    expect(addSelected(one, ['a'])).toBe(one);
    expect(addSelected(one, ['a', 'b']).size).toBe(2);
    expect(removeSelected(one, ['zzz'])).toBe(one);
  });

  it('drives the header box: none, some (indeterminate), all', () => {
    const items = many(3);
    expect(headerCheckboxState(items, NO_SELECTION)).toEqual({ checked: false, indeterminate: false });
    expect(headerCheckboxState(items, new Set(['k1']))).toEqual({ checked: false, indeterminate: true });
    expect(headerCheckboxState(items, new Set(['k1', 'k2', 'k3']))).toEqual({
      checked: true,
      indeterminate: false,
    });
    expect(headerCheckboxState([], NO_SELECTION).checked).toBe(false);
  });

  it('offers "select all matching" only when every loaded row is selected and more exist', () => {
    const items = many(3);
    const all = new Set(ids(3));
    expect(shouldOfferSelectAllMatching(items, all, true)).toBe(true);
    expect(shouldOfferSelectAllMatching(items, all, false)).toBe(false);
    expect(shouldOfferSelectAllMatching(items, new Set(['k1']), true)).toBe(false);
    expect(shouldOfferSelectAllMatching([], all, true)).toBe(false);
  });

  it('warns when a delete or disable could leave no enabled key', () => {
    const items = [cred({ id: 'a' }), cred({ id: 'b', enabled: false })];
    expect(wouldEmptyPool(1, items, ['a'])).toBe(true);
    expect(wouldEmptyPool(2, items, ['a'])).toBe(false);
    expect(wouldEmptyPool(1, items, ['b'])).toBe(false);
    // An id that is not loaded is assumed enabled: the warning errs toward showing.
    expect(wouldEmptyPool(1, items, ['not-loaded'])).toBe(true);
    expect(wouldEmptyPool(0, items, ['a'])).toBe(false);
  });
});

describe('queue rules around the table', () => {
  it('tracks only the keys still waiting or running', () => {
    let active = applyActiveEvents(new Map(), [
      { id: 'a', state: 'queued' },
      { id: 'b', state: 'queued' },
    ]);
    expect([...active]).toEqual([['a', 'queued'], ['b', 'queued']]);
    active = applyActiveEvents(active, [{ id: 'a', state: 'testing' }]);
    expect(active.get('a')).toBe('testing');
    active = applyActiveEvents(active, [{ id: 'a', state: 'ok' }, { id: 'b', state: 'skipped' }]);
    expect(active.size).toBe(0);
  });

  it('asks before a one-by-one run over 100 keys, never for parallel or short runs', () => {
    expect(needsSequentialConfirmation('sequential', 100)).toBe(false);
    expect(needsSequentialConfirmation('sequential', 101)).toBe(true);
    expect(needsSequentialConfirmation('parallel', 5000)).toBe(false);
  });
});

describe('UI kit: Checkbox and Progress', () => {
  it('renders a native, named checkbox and reflects the three states with a glyph', () => {
    const off = renderToStaticMarkup(<Checkbox checked={false} onCheckedChange={() => {}} label="Select Key 1" />);
    expect(off).toContain('type="checkbox"');
    expect(off).toContain('aria-label="Select Key 1"');
    expect(off).not.toContain('checked=""');
    const on = renderToStaticMarkup(<Checkbox checked onCheckedChange={() => {}} label="x" />);
    expect(on).toContain('checked=""');
    expect(on).toContain('<svg');
    const mixed = renderToStaticMarkup(
      <Checkbox checked={false} indeterminate onCheckedChange={() => {}} label="x" />,
    );
    expect(mixed).toContain('aria-checked="mixed"');
    expect(mixed).toContain('<svg');
    const disabled = renderToStaticMarkup(<Checkbox checked={false} disabled onCheckedChange={() => {}} label="x" />);
    expect(disabled).toContain('disabled=""');
  });

  it('exposes a progressbar with value, bounds and spoken text', () => {
    const html = renderToStaticMarkup(<Progress value={3} max={12} label="Key test progress" valueText="3 of 12" />);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="12"');
    expect(html).toContain('aria-valuetext="3 of 12"');
    expect(html).toContain('aria-label="Key test progress"');
    expect(html).toContain('width:25%');
  });

  it('clamps the percentage and survives a zero or invalid max', () => {
    expect(progressPercent(5, 0)).toBe(0);
    expect(progressPercent(-3, 10)).toBe(0);
    expect(progressPercent(30, 10)).toBe(100);
    expect(progressPercent(Number.NaN, 10)).toBe(0);
  });
});

const NOOP = (): void => {};

function renderTable(overrides: Partial<Parameters<typeof CredentialTable>[0]> = {}): string {
  return renderToStaticMarkup(
    <CredentialTable
      items={[
        cred({ id: 'a', label: 'Team A' }),
        cred({ id: 'b', label: 'Team B', health: 'invalid', lastStatus: 401, enabled: true }),
        cred({ id: 'c', label: 'Team C', enabled: false, availability: 'disabled' }),
      ]}
      selected={new Set(['a'])}
      activeStates={new Map()}
      latestResults={new Map()}
      pendingIds={new Set()}
      writeErrors={new Map()}
      now={NOW}
      showMakePrimary={false}
      refreshing={false}
      header={{ checked: false, indeterminate: true }}
      onToggleAll={NOOP}
      onToggleSelected={NOOP}
      onToggleEnabled={NOOP}
      onTest={NOOP}
      onEdit={NOOP}
      onMakePrimary={NOOP}
      onDelete={NOOP}
      {...overrides}
    />,
  );
}

describe('CredentialTable', () => {
  it('names every control after its key and shows only the mask', () => {
    const html = renderTable();
    for (const label of ['Team A', 'Team B', 'Team C']) {
      expect(html).toContain(`aria-label="Select ${label}"`);
      expect(html).toContain(`aria-label="Test ${label}"`);
      expect(html).toContain(`aria-label="Edit ${label}"`);
      expect(html).toContain(`aria-label="Delete ${label}"`);
    }
    expect(html).toContain('sk-a…9fQz');
    expect(html).toContain('aria-label="Select all loaded keys"');
    expect(html).toContain('aria-checked="mixed"');
    expect(html).toContain('<caption class="sr-only">Provider API keys</caption>');
  });

  it('states health in words, not colour alone', () => {
    const html = renderTable();
    expect(html).toContain('Healthy');
    expect(html).toContain('Invalid (401)');
    expect(html).toContain('Disabled');
    expect(html).toContain('role="switch"');
  });

  it('marks the selected row and its box', () => {
    const html = renderTable();
    expect(html.match(/type="checkbox"[^>]*checked=""/g)?.length).toBe(1);
  });

  it('shows Make primary only under the failover strategy', () => {
    expect(renderTable()).not.toContain('Make primary');
    expect(renderTable({ showMakePrimary: true })).toContain('Make primary Team A');
  });

  it('overlays Queued and Testing on the rows the queue holds', () => {
    const html = renderTable({ activeStates: new Map([['a', 'testing'], ['b', 'queued']]) });
    expect(html).toContain('Testing…');
    expect(html).toContain('Queued…');
  });

  it('adds the Inconclusive marker from the newest local answer', () => {
    const html = renderTable({ latestResults: new Map([['a', { inconclusive: true } as never]]) });
    expect(html).toContain('Inconclusive');
    expect(renderTable()).not.toContain('Inconclusive');
  });

  it('dims the rows, not the header, while a refetch is running', () => {
    expect(renderTable({ refreshing: true })).toContain('opacity-60');
    expect(renderTable()).not.toContain('opacity-60');
  });
});

describe('PoolSummaryTiles', () => {
  it('shows five counters and presses the one that matches the filter', () => {
    const html = renderToStaticMarkup(
      <PoolSummaryTiles summary={SUMMARY} activeFilter="disabled" onSelectFilter={NOOP} />,
    );
    expect(html).toContain('aria-label="Pool summary"');
    for (const label of ['Total', 'Available', 'Cooling down', 'Needs attention', 'Disabled']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('312');
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(buildPoolTiles(SUMMARY).map((tile) => tile.filter)).toEqual([
      'all',
      'healthy',
      'cooling',
      'attention',
      'disabled',
    ]);
  });
});

function barProps(overrides: Partial<SelectionBarProps> = {}): SelectionBarProps {
  return {
    count: 50,
    loadedCount: 50,
    offerSelectAllMatching: true,
    matchingTotal: 312,
    collecting: null,
    busy: false,
    testBusy: false,
    concurrency: 5,
    onConcurrencyChange: NOOP,
    onSelectAllMatching: NOOP,
    onEnable: NOOP,
    onDisable: NOOP,
    onTest: NOOP,
    onResetHealth: NOOP,
    onDelete: NOOP,
    onClear: NOOP,
    ...overrides,
  };
}

describe('SelectionBar', () => {
  it('offers every bulk action and the count', () => {
    const html = renderToStaticMarkup(<SelectionBar {...barProps()} />);
    expect(html).toContain('aria-label="Selected keys"');
    expect(html).toContain('50 selected');
    for (const action of ['Enable', 'Disable', 'Test selected', 'Reset health', 'Delete', 'Clear selection']) {
      expect(html).toContain(action);
    }
  });

  it('offers to select every matching key, with the count when it is known', () => {
    const html = renderToStaticMarkup(<SelectionBar {...barProps()} />);
    expect(html).toContain('All 50 loaded keys are selected.');
    expect(html).toContain('Select all 312 matching keys');
    const unknown = renderToStaticMarkup(<SelectionBar {...barProps({ matchingTotal: null })} />);
    expect(unknown).toContain('Select all matching keys');
    const hidden = renderToStaticMarkup(<SelectionBar {...barProps({ offerSelectAllMatching: false })} />);
    expect(hidden).not.toContain('matching keys');
  });

  it('disables the actions while a write is running', () => {
    const html = renderToStaticMarkup(<SelectionBar {...barProps({ busy: true })} />);
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(5);
  });
});

function view(overrides: Partial<QueueView> = {}): QueueView {
  return {
    phase: 'running',
    mode: 'parallel',
    concurrency: 5,
    progress: { done: 12, total: 40, ok: 9, failed: 2, inconclusive: 1, noCredit: 0 },
    summary: null,
    ...overrides,
  };
}

describe('TestQueueBanner', () => {
  it('is a polite live region with a labelled progress bar and a Cancel while running', () => {
    const html = renderToStaticMarkup(
      <TestQueueBanner
        view={view()}
        onCancel={NOOP}
        onRetryFailed={NOOP}
        onDeleteFailed={NOOP}
        deleteFailedCount={0}
        onDismiss={NOOP}
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="12"');
    expect(html).toContain('aria-valuemax="40"');
    expect(html).toContain('Testing keys · 12 of 40');
    expect(html).toContain('All at once · 5 at a time');
    expect(html).toContain('Cancel');
    expect(html).not.toContain('Dismiss');
  });

  it('reports the tallies in words', () => {
    expect(describeQueueProgress(view())).toBe('OK 9 · Failed 2 · Inconclusive 1 · Remaining 28');
  });

  it('spells out the keys that ran out of credit, which are part of Failed', () => {
    const withNoCredit = view({
      progress: { done: 12, total: 40, ok: 7, failed: 4, inconclusive: 1, noCredit: 3 },
    });
    expect(describeQueueProgress(withNoCredit)).toBe(
      'OK 7 · Failed 4 · No credit 3 · Inconclusive 1 · Remaining 28',
    );
  });

  it('offers Retest failed and Dismiss once finished, with the count of failures', () => {
    const summary = {
      ...view().progress,
      done: 40,
      mode: 'parallel' as const,
      cancelled: false,
      stoppedBySession: false,
      failedIds: ['a', 'b'],
      decisiveFailedIds: ['a', 'b'],
      skippedIds: [],
    };
    const html = renderToStaticMarkup(
      <TestQueueBanner
        view={view({ phase: 'finished', progress: summary, summary })}
        onCancel={NOOP}
        onRetryFailed={NOOP}
        onDeleteFailed={NOOP}
        deleteFailedCount={2}
        onDismiss={NOOP}
      />,
    );
    expect(html).toContain('Test run finished · 40 of 40 tested');
    expect(html).toContain('Finished: 9 ok · 2 failed · 1 inconclusive');
    expect(html).toContain('Retest failed (2)');
    // The one-click cleanup sits next to it, with the count of judged failures.
    expect(html).toContain('Delete failed (2)');
    expect(html).toContain('Dismiss');
    expect(html).not.toContain('>Cancel<');
  });

  it('says so when the session ended the run', () => {
    const summary = {
      ...view().progress,
      mode: 'sequential' as const,
      cancelled: false,
      stoppedBySession: true,
      failedIds: [],
      decisiveFailedIds: [],
      skippedIds: ['x', 'y'],
    };
    const html = renderToStaticMarkup(
      <TestQueueBanner
        view={view({ phase: 'finished', mode: 'sequential', summary })}
        onCancel={NOOP}
        onRetryFailed={NOOP}
        onDeleteFailed={NOOP}
        deleteFailedCount={2}
        onDismiss={NOOP}
      />,
    );
    expect(html).toContain('Test run stopped');
    expect(html).toContain('your session expired');
  });
});

/** Just enough of the controller for the list body; the hooks behind it are not run. */
function fakeController(state: Partial<PoolListState>, extra: { hasFilters?: boolean } = {}): PoolController {
  const full: PoolListState = { ...INITIAL_POOL_STATE, ...state };
  return {
    providerId: 'prov-1',
    now: NOW,
    pool: {
      state: full,
      selected: new Set<string>(),
      hasFilters: extra.hasFilters ?? false,
      total: full.summary.total,
      clearFilters: NOOP,
      reload: NOOP,
      loadMore: async () => {},
      toggleLoaded: NOOP,
      toggleOne: NOOP,
    },
    queue: { activeStates: new Map(), latestResults: new Map() },
    actions: {
      pendingIds: new Set(),
      writeErrors: new Map(),
      toggleEnabled: async () => {},
      makePrimary: async () => {},
    },
    runner: { testOne: async () => {} },
    openCreate: NOOP,
    openImport: NOOP,
    openEdit: NOOP,
    requestDelete: NOOP,
  } as unknown as PoolController;
}

describe('list states', () => {
  it('loading: a labelled spinner, no table', () => {
    const html = renderToStaticMarkup(<PoolListBody controller={fakeController({ phase: 'loading' })} strategy="round-robin" />);
    expect(html).toContain('Loading keys');
    expect(html).not.toContain('<table');
  });

  it('error: an alert with the message and Try again', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({ phase: 'error', errorMessage: 'The key list could not be loaded.', errorStatus: 500 })}
        strategy="round-robin"
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('The key list is unavailable');
    expect(html).toContain('Try again');
  });

  it('empty pool: explains the consequence and offers both ways to add keys', () => {
    const html = renderToStaticMarkup(
      <PoolListBody controller={fakeController({ phase: 'ready', refreshing: false })} strategy="round-robin" />,
    );
    expect(html).toContain('No keys yet');
    expect(html).toContain('cannot serve requests');
    expect(html).toContain('Add a key');
    expect(html).toContain('Import a .txt');
  });

  it('filters match nothing: says so and offers to clear them', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({ phase: 'ready', refreshing: false }, { hasFilters: true })}
        strategy="round-robin"
      />,
    );
    expect(html).toContain('No keys match your filters');
    expect(html).toContain('Clear filters');
    expect(html).not.toContain('No keys yet');
  });

  it('ready: the table, "Showing" and Load more while a cursor exists', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({
          phase: 'ready',
          refreshing: false,
          items: many(50),
          nextCursor: 'c1',
          summary: SUMMARY,
        })}
        strategy="round-robin"
      />,
    );
    expect(html).toContain('<table');
    expect(html).toContain('Showing 50 of 312');
    expect(html).toContain('Load more');
  });

  it('a 401 renders nothing: the shell answers it with the sign-in dialog', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({ phase: 'error', errorMessage: 'expired', errorStatus: 401 })}
        strategy="round-robin"
      />,
    );
    expect(html).toBe('');
  });

  it('a failed "Load more" keeps the rows and says what went wrong next to the footer', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({
          phase: 'ready',
          refreshing: false,
          items: many(3),
          nextCursor: 'c1',
          summary: SUMMARY,
          errorMessage: 'The server reported an internal error.',
          errorStatus: 500,
        })}
        strategy="round-robin"
      />,
    );
    expect(html).toContain('<table');
    expect(html).toContain('Could not load more keys: The server reported an internal error.');
  });

  it('a new "Load more" request clears the previous failure', () => {
    const failed = reducePool(
      reducePool(INITIAL_POOL_STATE, { type: 'first-page-loaded', page: page(many(2), 'c') }),
      { type: 'request-failed', message: 'boom', status: 500, append: true },
    );
    expect(failed.errorMessage).toBe('boom');
    expect(reducePool(failed, { type: 'more-requested' }).errorMessage).toBeNull();
  });

  it('ready, last page: no Load more', () => {
    const html = renderToStaticMarkup(
      <PoolListBody
        controller={fakeController({ phase: 'ready', refreshing: false, items: many(3), nextCursor: null })}
        strategy="round-robin"
      />,
    );
    expect(html).not.toContain('Load more');
  });
});

const ADMIN: UserPublic = {
  id: 'user-admin',
  username: 'admin',
  displayName: 'Admin',
  role: 'admin',
  status: 'active',
  tier: 'premium',
  createdAt: '2025-01-02T03:04:05.000Z',
  updatedAt: '2025-01-02T03:04:05.000Z',
  lastLoginAt: null,
};
const MEMBER: UserPublic = { ...ADMIN, id: 'user-member', username: 'member', role: 'member', tier: 'standard' };

function renderFor(state: Partial<AuthSnapshot>, node: ReactElement): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <AuthProvider initialState={state}>{node}</AuthProvider>
    </ToastProvider>,
  );
}

describe('role gate', () => {
  it('asks a guest to sign in and a member for an administrator, without any request', () => {
    const guest = renderFor(
      { status: 'guest', user: null, registrationEnabled: false },
      <ProviderPoolPanel providerId="prov-1" />,
    );
    expect(guest).toContain('Administrator access required');
    expect(guest).toContain('Sign in');
    const member = renderFor(
      { status: 'authenticated', user: MEMBER, registrationEnabled: false },
      <ProviderPoolPanel providerId="prov-1" />,
    );
    expect(member).toContain('Administrator access required');
    expect(member).toContain('Sign in with another account');
  });

  it('mounts the loader for an administrator (provider lookup first)', () => {
    const html = renderFor(
      { status: 'authenticated', user: ADMIN, registrationEnabled: true },
      <ProviderPoolPanel providerId="prov-1" />,
    );
    expect(html).toContain('Loading provider');
  });
});

describe('static boundaries of the workbench', () => {
  const dir = join(SRC, 'components/console/providers');
  const files = readdirSync(dir).map((name) => ({ name, source: readFileSync(join(dir, name), 'utf8') }));

  it('never persists a key: no browser storage, no direct fetch', () => {
    for (const { name, source } of files) {
      // The one exception is the shortcut on/off preference: it is not key material,
      // lives under its own key, and every access is inside try/catch.
      if (name !== 'use-pool-shortcuts.ts') {
        expect(source, name).not.toMatch(/localStorage|sessionStorage|indexedDB/);
      }
      expect(source, name).not.toMatch(/\bfetch\(/);
    }
  });

  it('stores nothing but the shortcut preference in the browser', () => {
    const source = files.find((file) => file.name === 'use-pool-shortcuts.ts')?.source ?? '';
    expect(source).toContain("'aragon.pool.shortcuts'");
    expect(source.match(/window\.localStorage/g)?.length).toBe(1);
    expect(source).not.toMatch(/sessionStorage|indexedDB|apiKey|credential/i);
  });

  it('cancels a running test queue when the page goes away', () => {
    const source = files.find((file) => file.name === 'use-credential-test-queue.ts')?.source ?? '';
    // Unmount and a provider switch both run this cleanup; buffered writes are dropped too.
    expect(source).toMatch(/useEffect\(\s*\(\) => \(\) => \{\s*queueRef\.current\?\.cancel\(\);/);
    expect(source).toContain('useEffect(() => discard, [discard]);');
  });

  it('the page passes the route id to the panel and sits under the admin-only entry', () => {
    const pageSource = readFileSync(join(SRC, 'app/console/providers/[id]/page.tsx'), 'utf8');
    expect(pageSource).toContain('<ProviderPoolPanel providerId={id} />');
    expect(pageSource).toContain("t('meta.providerKeys.title')");
  });
});
