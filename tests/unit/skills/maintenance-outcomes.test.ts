import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * AC-E-04: a throwing rollup must not take the rest of the maintenance beat down.
 *
 * `runMaintenanceBeat` returns one object literal, so every property is evaluated in order and
 * an exception in one of them skips the rest - which is exactly how a broken rollup would stop
 * the retention prunes without anyone noticing. The module is replaced before the beat is
 * imported, because the beat calls it directly.
 */
vi.mock('@/lib/agent/skills/outcomes', () => ({
  rollupSkillOutcomes: () => {
    throw new Error('database is busy');
  },
  SKILL_OUTCOME_SOURCE: 'outcome',
}));

const { runMaintenanceBeat } = await import('@/lib/agent/maintenance');
const { execute, queryAll } = await import('@/lib/db');
const { prepareTestEnv } = await import('../test-helpers');

beforeEach(() => {
  prepareTestEnv();
});

describe('a failing rollup is contained (AC-E-04)', () => {
  it('reports zero and still runs every later step', () => {
    const now = Date.now();
    // Two rows the later steps must be able to reach: an expired trace and an expired day.
    execute('INSERT INTO skill_fetch_events (id, at, skill_id, api_key_id, etag_hit) VALUES (?, ?, ?, ?, 0)', [
      'skfe_old',
      now - 4 * 86_400_000,
      'sk_one',
      'key-1',
    ]);
    execute(
      `INSERT INTO skill_usage_daily (day, skill_id, source, hints, fetched, unmet)
       VALUES ('2020-01-01', 'sk_one', 'card', 1, 0, 0)`,
    );

    const beat = runMaintenanceBeat(now);
    expect(beat.skillOutcomeRows).toBe(0);
    // The prunes after it still ran - that is the whole point of the containment.
    expect(beat.skillFetchTracesPruned).toBe(1);
    expect(beat.skillUsagePruned).toBe(1);
    expect(beat.skillEventsPruned).toBeGreaterThanOrEqual(0);
    expect(queryAll('SELECT id FROM skill_fetch_events')).toEqual([]);
  });
});
