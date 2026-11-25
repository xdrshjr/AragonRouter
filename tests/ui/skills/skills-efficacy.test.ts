import { describe, expect, it } from 'vitest';
import {
  MIN_SAMPLE,
  emptyStateOf,
  escalationRateOf,
  needsAttention,
  nextSort,
  readinessLevelOf,
  selfSufficiencyOf,
  sortBySignal,
  sortRows,
  summarizeSignals,
  type SkillSignalRow,
} from '@/components/console/skills/skills-efficacy';

function row(overrides: Partial<SkillSignalRow> = {}): SkillSignalRow {
  return {
    skillId: 'sk_one',
    slug: 'one',
    name: 'One',
    status: 'published',
    hints: 0,
    fetched: 0,
    dropped: 0,
    escalated: 0,
    continued: 0,
    helped: 0,
    misleading: 0,
    flagged: false,
    ...overrides,
  };
}

/** The pure layer behind the efficacy tab (spec E §4.4, AC-E-21). */
describe('the ratios never invent a number (AC-E-21)', () => {
  it('answers null under the sample floor instead of a fabricated 0%', () => {
    expect(selfSufficiencyOf({ hints: MIN_SAMPLE - 1, continued: 0 })).toBeNull();
    expect(escalationRateOf({ hints: MIN_SAMPLE - 1, escalated: 0 })).toBeNull();
  });

  it('rounds a real ratio to whole percent', () => {
    expect(selfSufficiencyOf({ hints: 40, continued: 30 })).toBe(75);
    expect(selfSufficiencyOf({ hints: 40, continued: 1 })).toBe(3);
    expect(escalationRateOf({ hints: 50, escalated: 25 })).toBe(50);
  });

  it('treats exactly MIN_SAMPLE as enough', () => {
    expect(selfSufficiencyOf({ hints: MIN_SAMPLE, continued: MIN_SAMPLE / 2 })).toBe(50);
  });
});

describe('needsAttention is one predicate, so the chip and the filter agree', () => {
  it('fires on a flagged row whatever its numbers are', () => {
    expect(needsAttention(row({ flagged: true, hints: 1 }))).toBe(true);
  });

  it('fires when a well-sampled card is nearly always pulled apart and never finished on its own', () => {
    expect(needsAttention(row({ hints: 100, escalated: 70, continued: 0 }))).toBe(true);
  });

  it('stays quiet when a single call completed on the card', () => {
    expect(needsAttention(row({ hints: 100, escalated: 70, continued: 1 }))).toBe(false);
  });

  it('stays quiet under the sample floor and below the escalation share', () => {
    expect(needsAttention(row({ hints: 10, escalated: 10, continued: 0 }))).toBe(false);
    expect(needsAttention(row({ hints: 100, escalated: 40, continued: 0 }))).toBe(false);
  });
});

describe('sorting and the headline summary', () => {
  it('sorts by deliveries, then by id, so the order is stable', () => {
    const rows = [
      row({ skillId: 'sk_b', hints: 5 }),
      row({ skillId: 'sk_c', hints: 5 }),
      row({ skillId: 'sk_a', hints: 40 }),
    ];
    expect(sortBySignal(rows).map((entry) => entry.skillId)).toEqual(['sk_a', 'sk_b', 'sk_c']);
    // The input is untouched: the panel sorts a copy.
    expect(rows[0]?.skillId).toBe('sk_b');
  });

  it('sums the window and counts the rows that need attention', () => {
    const summary = summarizeSignals([
      row({ skillId: 'sk_a', hints: 20, fetched: 2, escalated: 6, continued: 12 }),
      row({ skillId: 'sk_b', hints: 20, fetched: 1, escalated: 1, continued: 18, flagged: true }),
    ]);
    expect(summary).toEqual({
      hints: 40,
      fetched: 3,
      escalated: 7,
      continued: 30,
      selfSufficiency: 75,
      attention: 1,
    });
  });

  it('reports a null ratio for an empty window rather than 0%', () => {
    expect(summarizeSignals([])).toMatchObject({ hints: 0, selfSufficiency: null, attention: 0 });
  });

  it('reads the readiness level defensively', () => {
    expect(readinessLevelOf({ readiness: { level: 'weak' } })).toBe('weak');
    expect(readinessLevelOf({})).toBeNull();
  });
});

/** The table's headers are buttons, so the ordering rules are behaviour and get tested (§8.2). */
describe('sorting by a column and the three empty states', () => {
  it('orders by any column, both ways, and breaks ties by id', () => {
    const rows = [
      row({ skillId: 'sk_b', hints: 10, escalated: 1, helped: 0 }),
      row({ skillId: 'sk_a', hints: 10, escalated: 5, helped: 9 }),
      row({ skillId: 'sk_c', hints: 40, escalated: 0, helped: 3 }),
    ];
    expect(sortRows(rows, { key: 'hints', direction: 'desc' }).map((entry) => entry.skillId)).toEqual([
      'sk_c',
      'sk_a',
      'sk_b',
    ]);
    expect(sortRows(rows, { key: 'hints', direction: 'asc' }).map((entry) => entry.skillId)).toEqual([
      'sk_a',
      'sk_b',
      'sk_c',
    ]);
    expect(sortRows(rows, { key: 'escalated', direction: 'desc' }).map((entry) => entry.skillId)).toEqual([
      'sk_a',
      'sk_b',
      'sk_c',
    ]);
    expect(sortRows(rows, { key: 'helped', direction: 'desc' }).map((entry) => entry.skillId)).toEqual([
      'sk_a',
      'sk_c',
      'sk_b',
    ]);
  });

  it('keeps an unmeasurable ratio at the bottom in both directions', () => {
    const rows = [
      row({ skillId: 'sk_low', hints: 3, continued: 3 }),
      row({ skillId: 'sk_high', hints: 100, continued: 90 }),
      row({ skillId: 'sk_mid', hints: 100, continued: 40 }),
    ];
    for (const direction of ['asc', 'desc'] as const) {
      expect(
        sortRows(rows, { key: 'selfSufficiency', direction }).map((entry) => entry.skillId).at(-1),
      ).toBe('sk_low');
    }
    expect(
      sortRows(rows, { key: 'selfSufficiency', direction: 'desc' }).map((entry) => entry.skillId),
    ).toEqual(['sk_high', 'sk_mid', 'sk_low']);
  });

  it('flips the direction on the column already sorted and starts descending elsewhere', () => {
    expect(nextSort({ key: 'hints', direction: 'desc' }, 'hints')).toEqual({
      key: 'hints',
      direction: 'asc',
    });
    expect(nextSort({ key: 'hints', direction: 'asc' }, 'hints')).toEqual({
      key: 'hints',
      direction: 'desc',
    });
    expect(nextSort({ key: 'hints', direction: 'asc' }, 'escalated')).toEqual({
      key: 'escalated',
      direction: 'desc',
    });
  });

  it('tells the three zeroes apart', () => {
    // No row at all vs. rows that were never delivered vs. delivered with no outcome yet (§8.5).
    expect(emptyStateOf({ rows: 0, hints: 0, escalated: 0, continued: 0 })).toBe('noDeliveries');
    expect(emptyStateOf({ rows: 3, hints: 0, escalated: 0, continued: 0 })).toBe('noDeliveries');
    expect(emptyStateOf({ rows: 3, hints: 12, escalated: 0, continued: 0 })).toBe('awaitingOutcomes');
    expect(emptyStateOf({ rows: 3, hints: 12, escalated: 0, continued: 4 })).toBe('none');
    expect(emptyStateOf({ rows: 3, hints: 12, escalated: 2, continued: 0 })).toBe('none');
  });
});
