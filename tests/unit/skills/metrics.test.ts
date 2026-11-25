import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { allocateBudget, type SkillCardCandidate } from '@/lib/agent/inject/budget';
import { bookkeeping, resetBookkeepingForTests } from '@/lib/agent/bookkeeping';
import { skipCounters, resetSkipCountersForTests } from '@/lib/agent/counters';
import { statsOf } from '@/lib/agent/skills/service';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { createMemberSkill } from '@/lib/agent/skills/service';
import { queryAll } from '@/lib/db';
import { setupStore } from '../agent/helpers/store';

let users: { a: string; b: string };
let member: { userId: string; isAdmin: boolean };

const BASE_LIMITS = {
  totalUnits: 3200,
  reviewMaxChars: 600,
  memoryUnits: 1200,
  geneUnits: 1600,
  bodyTopK: 2,
  guidanceUnits: 800,
  capabilityUnits: 2000,
  skillUnits: 900,
  skillBodyUnits: 1400,
};

function card(id: string, slug: string, body: string): SkillCardCandidate {
  return {
    id,
    slug,
    full: `- [${slug}] v1 - when: x\n${body}`,
    compact: `- [${slug}] v1 - when: x - steps: 1) a`,
    score: 1,
    pinned: false,
  };
}

interface UsageRow {
  skill_id: string;
  source: string;
  hints: number;
  unmet: number;
}

function usageRows(): UsageRow[] {
  return queryAll<UsageRow>(
    'SELECT skill_id, source, hints, unmet FROM skill_usage_daily ORDER BY skill_id, source',
  );
}

beforeEach(() => {
  users = setupStore();
  resetSkillCacheForTests();
  resetBookkeepingForTests();
  resetSkipCountersForTests();
  member = { userId: users.a, isAdmin: false };
});

/**
 * AC-R2-08: a card the budget dropped is an `unmet` row, not a zero.
 *
 * The pipeline used to hardcode `unmet: 0` on every `source='card'` row, so the console's
 * headline metric could never move. The signal already existed in `plan.degraded`; these two
 * halves prove both ends of it.
 */
describe('the budget drop is recorded as unmet (AC-R2-08)', () => {
  it('places one card and degrades the other two when the sub-pool fits one', () => {
    const allocation = allocateBudget({
      review: null,
      pinned: [],
      related: [],
      genes: [],
      skills: [
        card('sk_1', 'one', 'a'.repeat(200)),
        card('sk_2', 'two', 'b'.repeat(200)),
        card('sk_3', 'three', 'c'.repeat(200)),
      ],
      limits: { ...BASE_LIMITS, skillUnits: 250 },
    });
    expect(allocation.plan.skill).toHaveLength(1);
    expect(allocation.plan.degraded).toEqual([
      { id: 'sk_2', kind: 'skill', reason: 'budget' },
      { id: 'sk_3', kind: 'skill', reason: 'budget' },
    ]);
    // A card is in exactly one of the two lists, so nothing is counted twice.
    const placed = new Set(allocation.plan.skill.map((entry) => entry.id));
    expect(allocation.plan.degraded.some((entry) => placed.has(entry.id))).toBe(false);
  });

  it('stores a card row and a budget row under separate primary keys', () => {
    // Exactly the two pushes `recordSkillHints` performs, through the same buffered writer.
    const day = new Date().toISOString().slice(0, 10);
    bookkeeping().push({ kind: 'skill', day, skillId: 'sk_1', source: 'card', hints: 1, fetched: 0, unmet: 0 });
    bookkeeping().push({ kind: 'skill', day, skillId: 'sk_2', source: 'budget', hints: 0, fetched: 0, unmet: 1 });
    bookkeeping().push({ kind: 'skill', day, skillId: 'sk_3', source: 'budget', hints: 0, fetched: 0, unmet: 1 });
    bookkeeping().flush();
    expect(usageRows()).toEqual([
      { skill_id: 'sk_1', source: 'card', hints: 1, unmet: 0 },
      { skill_id: 'sk_2', source: 'budget', hints: 0, unmet: 1 },
      { skill_id: 'sk_3', source: 'budget', hints: 0, unmet: 1 },
    ]);
  });

  it('reads the column as `dropped` in the statistics DTO', () => {
    const day = new Date().toISOString().slice(0, 10);
    bookkeeping().push({ kind: 'skill', day, skillId: 'sk_9', source: 'budget', hints: 0, fetched: 0, unmet: 1 });
    bookkeeping().flush();
    const stats = statsOf(30);
    expect(stats.totals.dropped).toBe(1);
    expect(stats.days[0]).toMatchObject({ skillId: 'sk_9', dropped: 1, hints: 0 });
  });

  it('wires the pipeline to the two-list accounting (source scan)', () => {
    // The pipeline entry point needs a whole request to run, so the call site is pinned
    // statically - the same technique the ownership tests use. Both halves must be present:
    // the new signature and the `budget` source.
    const source = readFileSync(join(process.cwd(), 'src/lib/agent/pipeline.ts'), 'utf8');
    expect(source).toContain('recordSkillHints(budget.skill, budget.degraded)');
    expect(source).toContain("source: 'budget'");
    expect(source).toContain("if (drop.kind !== 'skill') continue;");
  });
});

/** AC-E-20: the per-skill table is capped at 200 rows and says so. */
describe('the efficacy table is bounded and honest about it (AC-E-20)', () => {
  function seedSkills(count: number): void {
    const day = new Date().toISOString().slice(0, 10);
    for (let index = 0; index < count; index += 1) {
      bookkeeping().push({
        kind: 'skill',
        day,
        skillId: `sk_${String(index).padStart(4, '0')}`,
        source: 'card',
        hints: index + 1,
        fetched: 0,
        unmet: 0,
      });
    }
    bookkeeping().flush();
  }

  it('returns exactly 200 rows and truncated=false at the boundary', () => {
    seedSkills(SKILL_LIMITS.efficacySkillRowsMax);
    const stats = statsOf(7);
    expect(stats.bySkill).toHaveLength(SKILL_LIMITS.efficacySkillRowsMax);
    expect(stats.truncated).toBe(false);
  });

  it('returns 200 rows and truncated=true one row past it', () => {
    seedSkills(SKILL_LIMITS.efficacySkillRowsMax + 1);
    const stats = statsOf(7);
    expect(stats.bySkill).toHaveLength(SKILL_LIMITS.efficacySkillRowsMax);
    expect(stats.truncated).toBe(true);
    // Most delivered first: the row that fell off is the least delivered one.
    expect(stats.bySkill[0]?.hints).toBe(SKILL_LIMITS.efficacySkillRowsMax + 1);
    expect(stats.bySkill.at(-1)?.hints).toBe(2);
  });

  it('keeps `top` at ten rows for the older card', () => {
    seedSkills(12);
    expect(statsOf(7).top).toHaveLength(10);
  });
});

/** AC-R2-09: only the four `skill_*` skip reasons reach the skill statistics page. */
describe('the statistics page sees only skill reasons (AC-R2-09)', () => {
  it('filters the in-process counters down to the skill gates', () => {
    skipCounters().record('skill_master_off');
    skipCounters().record('skill_master_off');
    skipCounters().record('skill_user_off');
    skipCounters().record('inject_error');
    skipCounters().record('tier_denied');

    const stats = statsOf(7);
    expect(stats.bySkip).toEqual([
      { reason: 'skill_master_off', count: 2 },
      { reason: 'skill_user_off', count: 1 },
    ]);
    expect(stats.bySkip.some((row) => row.reason === 'inject_error')).toBe(false);
  });

  it('reports an empty list when nothing was skipped', () => {
    expect(statsOf(7).bySkip).toEqual([]);
  });

  it('reports zeroes for a library that was written but never served', () => {
    createMemberSkill(member, { slug: 'a-one', name: 'A one', body: 'body' });
    const stats = statsOf(7);
    // Usage rows come from the injection pipeline, not from an edit: existing is not served.
    expect(stats.days).toEqual([]);
    // The efficacy round added the two outcome totals; a library nobody served has none either.
    expect(stats.totals).toEqual({
      hints: 0,
      fetched: 0,
      dropped: 0,
      escalated: 0,
      continued: 0,
    });
  });
});
