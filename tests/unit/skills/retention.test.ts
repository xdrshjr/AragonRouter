import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemberSkill } from '@/lib/agent/skills/service';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { insertSkillEvent, pruneSkillEvents } from '@/lib/agent/skills/repository';
import { runMaintenanceBeat } from '@/lib/agent/maintenance';
import { SKILL_LIMITS } from '@/lib/agent/limits';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { execute, queryAll } from '@/lib/db';
import { setupStore } from '../agent/helpers/store';

const DAY_MS = 86_400_000;

let users: { a: string; b: string };

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  invalidateAgentConfigCache();
});

interface EventRow {
  id: string;
  at: number;
}

function events(): EventRow[] {
  return queryAll<EventRow>('SELECT id, at FROM skill_events ORDER BY at ASC');
}

/**
 * AC-R2-16: `skill_events` is pruned by the maintenance beat.
 *
 * The table has no foreign key on purpose - an audit trail outlives the row it describes - so
 * nothing else ever deletes from it; without this step a library that is merely edited grows
 * without bound.
 */
describe('skill_events retention (AC-R2-16)', () => {
  it('drops the rows older than the retention window and keeps the rest', () => {
    const now = Date.now();
    insertSkillEvent({ skillId: null, slug: null, scope: null, kind: 'create', at: now - 199 * DAY_MS });
    insertSkillEvent({ skillId: null, slug: null, scope: null, kind: 'update', at: now });
    expect(events()).toHaveLength(2);

    const removed = pruneSkillEvents(SKILL_LIMITS.eventRetentionDays, now);
    expect(removed).toBe(1);
    expect(events()).toHaveLength(1);
    expect(events()[0]?.at).toBe(now);
  });

  it('runs the same prune inside the maintenance beat', () => {
    const now = Date.now();
    insertSkillEvent({ skillId: null, slug: null, scope: null, kind: 'create', at: now - 181 * DAY_MS });
    const beat = runMaintenanceBeat(now);
    expect(beat.skillEventsPruned).toBe(1);
    expect(events()).toEqual([]);
  });

  it('keeps the window at 180 days, the same as the usage aggregates', () => {
    expect(SKILL_LIMITS.eventRetentionDays).toBe(180);
  });
});

/**
 * AC-R2-17: the orphan assertion finally runs.
 *
 * The honest limitation is recorded in the design: foreign keys are on, so an orphan cannot be
 * built here. This proves the assertion is wired into the beat and reports a number.
 */
describe('the orphan assertion reaches the maintenance beat (AC-R2-17)', () => {
  it('reports a zero for an empty library', () => {
    const beat = runMaintenanceBeat();
    expect(typeof beat.skillOrphans).toBe('number');
    expect(beat.skillOrphans).toBe(0);
  });

  it('reports a zero for a library with rows and attachments', () => {
    createMemberSkill({ userId: users.a, isAdmin: false }, {
      slug: 'a-one',
      name: 'A one',
      body: 'body',
    });
    const beat = runMaintenanceBeat();
    expect(beat.skillOrphans).toBe(0);
  });
});

/**
 * The efficacy round inside the maintenance beat (spec E §4.1.4 / R-08).
 *
 * Ordering cannot be observed through the data - with a 3-day TTL and a 3-day rollup window a
 * trace is never both inside the window and past the cutoff (this is reported as IF-E-3 in the
 * design document). So the order is pinned where it is actually written: the property order of
 * the returned object literal, which *is* the execution order.
 */
describe('the outcome rollup is wired ahead of the prunes (AC-E-04)', () => {
  it('evaluates skillOutcomeRows before skillUsagePruned and skillFetchTracesPruned', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/agent/maintenance.ts'), 'utf8');
    const order = (marker: string): number => {
      const at = source.indexOf(marker);
      expect(at, `${marker} is missing from the beat`).toBeGreaterThan(-1);
      return at;
    };
    const rollup = order('skillOutcomeRows:');
    expect(rollup).toBeLessThan(order('skillUsagePruned:'));
    expect(rollup).toBeLessThan(order('skillFetchTracesPruned:'));
  });

  it('reports the two new fields and prunes expired traces', () => {
    const now = Date.now();
    execute('INSERT INTO skill_fetch_events (id, at, skill_id, api_key_id, etag_hit) VALUES (?, ?, ?, ?, 0)', [
      'skfe_old',
      now - 4 * DAY_MS,
      'sk_one',
      'key-1',
    ]);
    const beat = runMaintenanceBeat(now);
    expect(beat.skillOutcomeRows).toBe(0);
    expect(beat.skillFetchTracesPruned).toBe(1);
    expect(queryAll('SELECT id FROM skill_fetch_events')).toEqual([]);
  });

  it('keeps a trace inside the three-day window', () => {
    const now = Date.now();
    execute('INSERT INTO skill_fetch_events (id, at, skill_id, api_key_id, etag_hit) VALUES (?, ?, ?, ?, 0)', [
      'skfe_fresh',
      now - DAY_MS,
      'sk_one',
      'key-1',
    ]);
    expect(runMaintenanceBeat(now).skillFetchTracesPruned).toBe(0);
    expect(queryAll('SELECT id FROM skill_fetch_events')).toHaveLength(1);
  });
});
