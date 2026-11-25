import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONTINUED_SQL,
  ESCALATED_SQL,
  readSkillOutcomeRows,
  rollupSkillOutcomes,
} from '@/lib/agent/skills/outcomes';
import { insertSkillFetchEvent } from '@/lib/agent/skills/repository';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { execute, queryAll, queryOne } from '@/lib/db';
import { prepareTestEnv, createMemberUser } from '../test-helpers';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 4, 20, 12, 0, 0);
const KEY = 'key-1';
const OTHER_KEY = 'key-2';

let userId: string;

/** One `inject` row the way the pipeline buffers it: ids only, no text. */
function inject(at: number, skillIds: readonly string[], apiKeyId: string | null = KEY): void {
  execute(
    `INSERT INTO agent_runs (id, user_id, api_key_id, model_id, kind, status, detail_json, created_at)
     VALUES (?, ?, ?, 'public-model', 'inject', 'ok', ?, ?)`,
    [
      `run_${Math.random().toString(36).slice(2, 10)}`,
      userId,
      apiKeyId,
      JSON.stringify({ skills: { ids: [...skillIds], units: 90, forms: skillIds.map(() => 'full') } }),
      at,
    ],
  );
}

/** One `request_logs` row; `latency` is how long *that* request took. */
function call(at: number, latency: number, options: { key?: string; status?: number } = {}): void {
  execute(
    `INSERT INTO request_logs (id, created_at, protocol, path, status, latency_ms, api_key_id)
     VALUES (?, ?, 'anthropic', '/v1/messages', ?, ?, ?)`,
    [
      `log_${Math.random().toString(36).slice(2, 10)}`,
      at,
      options.status ?? 200,
      latency,
      options.key ?? KEY,
    ],
  );
}

function fetchTrace(skillId: string, at: number, key = KEY, etagHit = false): void {
  insertSkillFetchEvent({ at, skillId, apiKeyId: key, etagHit });
}

interface OutcomeRow {
  day: string;
  skillId: string;
  escalated: number;
  continued: number;
}

function outcomeRows(): OutcomeRow[] {
  return queryAll<OutcomeRow>(
    `SELECT day, skill_id AS skillId, escalated, continued FROM skill_usage_daily
      WHERE source = 'outcome' ORDER BY day, skill_id`,
  );
}

/** The reader returns escalated rows then continued rows; compare in one stable order. */
function sortedRows(from: number, to: number): OutcomeRow[] {
  return readSkillOutcomeRows(from, to).sort((a, b) => a.skillId.localeCompare(b.skillId));
}

beforeEach(() => {
  prepareTestEnv();
  userId = createMemberUser('outcome-member').id;
});

/**
 * The post-delivery attribution of spec E §4.1: what a client did in the 30 minutes after a
 * card rode along.
 */
describe('skill outcome attribution (AC-E-01/05/06/07)', () => {
  it('counts a pull by the same key as escalated, inside the window (AC-E-01)', () => {
    inject(NOW, ['sk_one']);
    fetchTrace('sk_one', NOW + 5 * MINUTE);
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([
      { day: '2026-05-20', skillId: 'sk_one', escalated: 1, continued: 0 },
    ]);
  });

  it('ignores a pull outside the window and a pull by another key (AC-E-05)', () => {
    inject(NOW, ['sk_one', 'sk_two']);
    fetchTrace('sk_one', NOW + SKILL_LIMITS.outcomeWindowMs + MINUTE);
    fetchTrace('sk_two', NOW + MINUTE, OTHER_KEY);
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([]);
  });

  it('counts a later successful call without a pull as continued (AC-E-06)', () => {
    inject(NOW, ['sk_one']);
    // The later request STARTED a minute after delivery and took two seconds.
    call(NOW + MINUTE + 2000, 2000);
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([
      { day: '2026-05-20', skillId: 'sk_one', escalated: 0, continued: 1 },
    ]);
  });

  it('does not count a failed later call', () => {
    inject(NOW, ['sk_one']);
    call(NOW + MINUTE + 2000, 2000, { status: 500 });
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([]);
  });

  it('splits two cards of one injection: the pulled one escalates, the other continues (AC-E-07)', () => {
    inject(NOW, ['sk_pulled', 'sk_kept']);
    fetchTrace('sk_pulled', NOW + MINUTE);
    call(NOW + 2 * MINUTE + 1500, 1500);
    expect(sortedRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([
      { day: '2026-05-20', skillId: 'sk_kept', escalated: 0, continued: 1 },
      { day: '2026-05-20', skillId: 'sk_pulled', escalated: 1, continued: 0 },
    ]);
  });
});

/**
 * AC-E-23, the P0 of the design review: the injection's OWN log row must never be read as a
 * following request. `request_logs` is written when the response ends, i.e. after the injection
 * timestamp, with the same `api_key_id` - so a naive `created_at > injected_at` makes every
 * successful injection count itself and the self-sufficiency rate structurally ~100%.
 */
describe('the injecting request never counts itself as continued (AC-E-23)', () => {
  it('scores zero when the only call is the one that carried the card', () => {
    // The request began before the injection and finished 800 ms later.
    call(NOW + 800, 800);
    inject(NOW, ['sk_one']);
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([]);
  });

  it('scores exactly one when the same key sends another successful request', () => {
    call(NOW + 800, 800);
    inject(NOW, ['sk_one']);
    call(NOW + 3 * MINUTE + 1200, 1200);
    expect(readSkillOutcomeRows(NOW - 60 * MINUTE, NOW + 60 * MINUTE)).toEqual([
      { day: '2026-05-20', skillId: 'sk_one', escalated: 0, continued: 1 },
    ]);
  });
});

describe('the rollup is idempotent and windowed (AC-E-03)', () => {
  it('writes the same numbers when it runs twice', () => {
    inject(NOW, ['sk_one']);
    fetchTrace('sk_one', NOW + MINUTE);
    inject(NOW + 2 * MINUTE, ['sk_two']);
    call(NOW + 3 * MINUTE + 1000, 1000);

    expect(rollupSkillOutcomes(NOW + 10 * MINUTE)).toBe(2);
    const first = outcomeRows();
    expect(rollupSkillOutcomes(NOW + 10 * MINUTE)).toBe(2);
    expect(outcomeRows()).toEqual(first);
    // The later call belongs to both windows, but only `sk_two` may claim it as continued:
    // `sk_one` was pulled apart, and the two outcomes are mutually exclusive per card.
    expect(first).toEqual([
      { day: '2026-05-20', skillId: 'sk_one', escalated: 1, continued: 0 },
      { day: '2026-05-20', skillId: 'sk_two', escalated: 0, continued: 1 },
    ]);
  });

  it('keeps three days so one missed beat cannot lose a day', () => {
    const twoDaysAgo = NOW - 2 * 86_400_000;
    inject(twoDaysAgo, ['sk_old']);
    fetchTrace('sk_old', twoDaysAgo + MINUTE);
    // A beat that only runs today still sees the whole three-day window.
    expect(rollupSkillOutcomes(NOW)).toBe(1);
    expect(queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM skill_usage_daily WHERE source = 'outcome'")?.n).toBe(1);
  });

  it('leaves the hint and fetch counters of the same table untouched', () => {
    execute(
      `INSERT INTO skill_usage_daily (day, skill_id, source, hints, fetched, unmet)
       VALUES ('2026-05-20', 'sk_one', 'card', 4, 2, 1)`,
    );
    inject(NOW, ['sk_one']);
    fetchTrace('sk_one', NOW + MINUTE);
    rollupSkillOutcomes(NOW + 10 * MINUTE);
    const card = queryOne<{ hints: number; fetched: number; unmet: number; escalated: number }>(
      "SELECT hints, fetched, unmet, escalated FROM skill_usage_daily WHERE source = 'card'",
    );
    expect(card).toEqual({ hints: 4, fetched: 2, unmet: 1, escalated: 0 });
  });
});

describe('the two queries are indexed (AC-E-02)', () => {
  function plan(sql: string): string {
    return queryAll<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, [
      NOW - 60 * MINUTE,
      NOW + 60 * MINUTE,
      SKILL_LIMITS.outcomeWindowMs,
    ])
      .map((row) => String(row.detail))
      .join(' | ');
  }

  it('never scans agent_runs', () => {
    expect(plan(ESCALATED_SQL)).not.toMatch(/SCAN agent_runs/);
    expect(plan(CONTINUED_SQL)).not.toMatch(/SCAN agent_runs/);
  });

  it('never scans skill_fetch_events', () => {
    expect(plan(ESCALATED_SQL)).not.toMatch(/SCAN skill_fetch_events/);
  });
});
