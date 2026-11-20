/**
 * The pure helpers of the Intelligence panel: tab routing, model filtering, the optimistic
 * edit / rollback pair, the checklist, chart geometry, clamps and the config diff (AC-53).
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG_VIEW,
  type AgentStats,
  type ModelRow,
} from '@/components/console/intelligence/intelligence-types';
import {
  CONFIG_BOUNDS,
  breakerRemainingMs,
  checklistItems,
  clampNumber,
  describeTarget,
  diffConfig,
  filterModelRows,
  formatCountdown,
  isCompleteTarget,
  isEmptyPatch,
  isOutOfBounds,
  modelState,
  needsFastModelHint,
  readTabFromSearch,
  restoreRows,
  revertFeature,
  sameTarget,
  showChecklist,
  skipBars,
  sparkPoints,
  tabSearch,
  toggleAll,
  toggleId,
  withFeature,
  withPreset,
  withoutRow,
} from '@/components/console/intelligence/intelligence-view';

function row(modelId: string, patch: Partial<ModelRow> = {}): ModelRow {
  return {
    modelId,
    kind: 'model',
    reflection: false,
    gene: false,
    memory: false,
    explicit: false,
    fastOverride: null,
    reflectionEvery: null,
    focus: null,
    placement: null,
    note: '',
    orphan: false,
    ...patch,
  };
}

const ROWS: ModelRow[] = [
  row('claude-sonnet-4', { explicit: true, reflection: true, gene: true }),
  row('fast-pool', { kind: 'route', explicit: true }),
  row('gpt-4.1'),
];

describe('tab routing', () => {
  it('reads the tab from the query and falls back to the overview', () => {
    expect(readTabFromSearch('?tab=models')).toBe('models');
    expect(readTabFromSearch('?tab=fast-model')).toBe('fastModel');
    expect(readTabFromSearch('?tab=nope')).toBe('overview');
    expect(readTabFromSearch('')).toBe('overview');
  });

  it('round-trips every tab through its query string', () => {
    for (const tab of ['models', 'fastModel', 'tiers', 'users', 'activity', 'advanced'] as const) {
      expect(readTabFromSearch(tabSearch(tab))).toBe(tab);
    }
    expect(tabSearch('overview')).toBe('');
  });
});

describe('model rows', () => {
  it('classifies rows: unset follows the defaults, off has a row with nothing on', () => {
    expect(modelState(ROWS[0] as ModelRow)).toBe('on');
    expect(modelState(ROWS[1] as ModelRow)).toBe('off');
    expect(modelState(ROWS[2] as ModelRow)).toBe('unset');
  });

  it('filters by name, state and kind', () => {
    const base = { query: '', state: 'all', kind: 'all' } as const;
    expect(filterModelRows(ROWS, { ...base, query: 'GPT' }).map((r) => r.modelId)).toEqual(['gpt-4.1']);
    expect(filterModelRows(ROWS, { ...base, state: 'unset' }).map((r) => r.modelId)).toEqual(['gpt-4.1']);
    expect(filterModelRows(ROWS, { ...base, kind: 'route' }).map((r) => r.modelId)).toEqual(['fast-pool']);
    expect(filterModelRows(ROWS, { ...base, state: 'on', kind: 'route' })).toEqual([]);
  });

  it('flips one switch optimistically and marks the row explicit', () => {
    const next = withFeature(ROWS, 'gpt-4.1', 'memory', true);
    expect(next[2]).toMatchObject({ memory: true, explicit: true });
    expect(next[0]).toBe(ROWS[0]);
  });

  it('puts the previous value back when the write fails, without touching other switches', () => {
    const before = ROWS[2];
    let rows = withFeature(ROWS, 'gpt-4.1', 'memory', true);
    rows = withFeature(rows, 'gpt-4.1', 'gene', true);
    const rolledBack = revertFeature(rows, before, 'memory');
    expect(rolledBack[2]).toMatchObject({ memory: false, gene: true, explicit: false });
  });

  it('applies the three presets to the selected rows only', () => {
    const ids = new Set(['fast-pool', 'gpt-4.1']);
    const light = withPreset(ROWS, ids, 'light');
    expect(light[1]).toMatchObject({ reflection: false, gene: true, memory: true, explicit: true });
    expect(light[0]).toBe(ROWS[0]);
    const full = withPreset(ROWS, ids, 'full');
    expect(full[2]).toMatchObject({ reflection: true, gene: true, memory: true });
    const off = withPreset(ROWS, new Set(['claude-sonnet-4']), 'off');
    expect(off[0]).toMatchObject({ reflection: false, gene: false, memory: false });
  });

  it('restores a failed bulk preset from the snapshot', () => {
    const ids = new Set(['fast-pool', 'gpt-4.1']);
    const applied = withPreset(ROWS, ids, 'full');
    expect(restoreRows(applied, ROWS, ids)).toEqual(ROWS);
  });

  it('removes an orphan after a cleanup', () => {
    expect(withoutRow(ROWS, 'gpt-4.1').map((r) => r.modelId)).toEqual(['claude-sonnet-4', 'fast-pool']);
  });

  it('warns about reflection without a fast model only when both conditions hold', () => {
    const reflecting = ROWS[0] as ModelRow;
    expect(needsFastModelHint(reflecting, false)).toBe(true);
    expect(needsFastModelHint(reflecting, true)).toBe(false);
    expect(needsFastModelHint(ROWS[1] as ModelRow, false)).toBe(false);
  });

  it('toggles single and all selections', () => {
    expect([...toggleId(new Set(), 'a')]).toEqual(['a']);
    expect([...toggleId(new Set(['a']), 'a')]).toEqual([]);
    expect(toggleAll(new Set(), ROWS).size).toBe(3);
    expect(toggleAll(new Set(ROWS.map((r) => r.modelId)), ROWS).size).toBe(0);
  });
});

describe('fast target', () => {
  it('describes, completes and compares targets', () => {
    const options = {
      providers: [{ id: 'p1', name: 'Anthropic', protocol: 'anthropic' as const, enabled: true, models: [] }],
      routes: [],
      current: null,
    };
    expect(describeTarget(null, options)).toBeNull();
    expect(describeTarget({ kind: 'route', publicModelId: 'fast-pool' }, options)).toBe('fast-pool');
    expect(describeTarget({ kind: 'provider', providerId: 'p1', modelId: 'haiku' }, options)).toBe('Anthropic / haiku');
    expect(isCompleteTarget({ kind: 'provider', providerId: 'p1', modelId: '' })).toBe(false);
    expect(isCompleteTarget({ kind: 'route', publicModelId: 'x' })).toBe(true);
    expect(sameTarget({ kind: 'route', publicModelId: 'x' }, { kind: 'route', publicModelId: 'x' })).toBe(true);
    expect(sameTarget({ kind: 'route', publicModelId: 'x' }, null)).toBe(false);
    expect(sameTarget(null, null)).toBe(true);
  });
});

describe('onboarding checklist', () => {
  const stats = (enabled: number): AgentStats => ({
    series: [],
    totals: { injected: 0, reviews: 0, advice: 0, learned: 0, failures: 0 },
    tokens: { input: 0, output: 0 },
    byModel: [],
    bySkip: [],
    bySkipSince: null,
    droppedBookkeeping: 0,
    advice: { helpful: 0, noise: 0, unrated: 0 },
    preflight: { count: 0, timeouts: 0, p50Ms: null, p95Ms: null },
    compat: { suspects: [], unknownTags: [], since: null },
    enabledModels: Array.from({ length: enabled }, (_, i) => ({
      modelId: `m${i}`,
      reflection: true,
      gene: false,
      memory: false,
    })),
  });

  it('tracks the three steps in order and hides itself when all are done', () => {
    const fresh = checklistItems(DEFAULT_CONFIG_VIEW, stats(0));
    expect(fresh.map((i) => i.done)).toEqual([false, false, false]);
    expect(showChecklist(fresh)).toBe(true);
    const ready = checklistItems(
      { ...DEFAULT_CONFIG_VIEW, enabled: true, fast: { ...DEFAULT_CONFIG_VIEW.fast, target: { kind: 'route', publicModelId: 'x' } } },
      stats(2),
    );
    expect(ready.every((i) => i.done)).toBe(true);
    expect(showChecklist(ready)).toBe(false);
  });
});

describe('chart and numbers', () => {
  it('builds sparkline points inside the box and survives empty and flat input', () => {
    expect(sparkPoints([], 120, 28)).toBe('');
    const points = sparkPoints([0, 5, 10], 120, 28).split(' ');
    expect(points).toHaveLength(3);
    expect(points[0]?.startsWith('2.0,')).toBe(true);
    expect(sparkPoints([0, 0, 0], 120, 28)).not.toContain('NaN');
    expect(sparkPoints([4], 120, 28)).toContain('60.0,');
  });

  it('turns skip counts into the largest-first percent bars', () => {
    const bars = skipBars([
      { reason: 'user_off', count: 20 },
      { reason: 'model_not_enabled', count: 60 },
      { reason: 'tier_denied', count: 20 },
    ]);
    expect(bars[0]).toMatchObject({ reason: 'model_not_enabled', percent: 60 });
    expect(skipBars([])).toEqual([]);
    expect(skipBars([{ reason: 'user_off', count: 0 }])).toEqual([]);
  });

  it('counts the breaker down and never goes negative', () => {
    const open = { state: 'open' as const, failures: 5, openedAt: 0, retryAt: 10_000, lastFailure: null, maxConsecutiveFailures: 5, cooldownSec: 300 };
    expect(breakerRemainingMs(open, 4_000)).toBe(6_000);
    expect(breakerRemainingMs(open, 20_000)).toBe(0);
    expect(breakerRemainingMs({ ...open, state: 'closed' }, 0)).toBe(0);
    expect(breakerRemainingMs(null, 0)).toBe(0);
    expect(formatCountdown(192_000)).toBe('3:12');
    expect(formatCountdown(5_000)).toBe('0:05');
  });

  it('clamps like the server does and flags what it would change', () => {
    expect(clampNumber('99', CONFIG_BOUNDS.everyTurns, 3)).toBe(20);
    expect(clampNumber(0, CONFIG_BOUNDS.everyTurns, 3)).toBe(1);
    expect(clampNumber('abc', CONFIG_BOUNDS.everyTurns, 3)).toBe(3);
    expect(clampNumber('2.6', CONFIG_BOUNDS.everyTurns, 3)).toBe(3);
    expect(isOutOfBounds('21', CONFIG_BOUNDS.everyTurns)).toBe(true);
    expect(isOutOfBounds('5', CONFIG_BOUNDS.everyTurns)).toBe(false);
    expect(isOutOfBounds('', CONFIG_BOUNDS.everyTurns)).toBe(true);
    expect(CONFIG_BOUNDS.fastCallsPerDay.min).toBe(0);
  });
});

describe('config diff', () => {
  it('carries only the keys that changed, one section deep', () => {
    const draft = {
      ...DEFAULT_CONFIG_VIEW,
      inject: { ...DEFAULT_CONFIG_VIEW.inject, placement: 'system' as const },
      gene: { ...DEFAULT_CONFIG_VIEW.gene, perUserCap: 100 },
    };
    expect(diffConfig(draft, DEFAULT_CONFIG_VIEW)).toEqual({
      inject: { placement: 'system' },
      gene: { perUserCap: 100 },
    });
    expect(isEmptyPatch(diffConfig(DEFAULT_CONFIG_VIEW, DEFAULT_CONFIG_VIEW))).toBe(true);
  });
});
