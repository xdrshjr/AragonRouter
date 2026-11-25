/**
 * Attribution of what happened *after* a card was delivered (spec E §4.1.3).
 *
 * `hints` says "this card rode along". These two say what a client did next, keyed by the same
 * `ar-` key, inside a 30-minute window:
 *
 * - `escalated`: the key pulled this skill's full text (L2), i.e. the card was not enough;
 * - `continued`: the key made another successful call that **started** after the card was
 *   delivered, without pulling the full text - i.e. the card was enough.
 *
 * Both are upper bounds, never causal claims: any successful call of the same key counts, so a
 * busy key inflates `continued` (L-E-1/L-E-2). The console labels them as such.
 *
 * The rows live in `skill_usage_daily` under `source = 'outcome'`, which no other writer
 * touches, and the whole window is zeroed before it is set - so running the rollup twice, or
 * after a restart, produces the same numbers.
 */
import { execute, queryAll, withTransaction } from '@/lib/db';
import { SKILL_LIMITS } from '@/lib/agent/limits';
import {
  SKILL_OUTCOME_SOURCE,
  upsertSkillOutcomeDaily,
  type SkillOutcomeDelta,
} from '@/lib/agent/skills/select';

/** Re-exported so a reader of this module sees the row source it writes (defined in `select.ts`). */
export { SKILL_OUTCOME_SOURCE };

const DAY_MS = 86_400_000;

export type { SkillOutcomeDelta };

/**
 * The injected card ids of every injection in the window, one row per id.
 *
 * `json_each(detail_json, '$.skills.ids')` yields nothing for an injection that carried no
 * skill, so a library-wide scan never pays for requests without cards. `json_valid` keeps a
 * damaged row from raising `malformed JSON`.
 */
const INJECTED_IDS = `FROM agent_runs r, json_each(r.detail_json, '$.skills.ids') AS ids
 WHERE r.kind = 'inject'
   AND r.created_at >= ? AND r.created_at < ?
   AND json_valid(r.detail_json)
   AND r.api_key_id IS NOT NULL`;

/** Same key, same skill, pulled full text strictly after delivery and inside the window. */
const ESCALATED_MATCH = `EXISTS (
     SELECT 1 FROM skill_fetch_events f
      WHERE f.skill_id = ids.value
        AND f.api_key_id = r.api_key_id
        AND f.at > r.created_at
        AND f.at <= r.created_at + ?)`;

/**
 * Same key, another successful call that **began** after the card was delivered.
 *
 * `l.created_at - l.latency_ms` is the start of the later request. Without it the injection's
 * own log row qualifies (it is written when the response ends, i.e. after `r.created_at`, with
 * the same `api_key_id`), so every successful injection would count itself as continued and
 * the self-sufficiency rate would be structurally ~100% (spec E R-01).
 */
const CONTINUED_MATCH = `EXISTS (
     SELECT 1 FROM request_logs l
      WHERE l.api_key_id = r.api_key_id
        AND l.status < 400
        AND l.created_at - l.latency_ms > r.created_at
        AND l.created_at <= r.created_at + ?)`;

export const ESCALATED_SQL = `SELECT date(r.created_at / 1000, 'unixepoch') AS day,
       ids.value AS skill_id,
       COUNT(*) AS n
  ${INJECTED_IDS}
   AND ${ESCALATED_MATCH}
 GROUP BY day, skill_id`;

/**
 * `continued` is defined as "no pull **and** another call", so a card that was both pulled and
 * followed by another request lands in `escalated` only: the two are mutually exclusive.
 */
export const CONTINUED_SQL = `SELECT date(r.created_at / 1000, 'unixepoch') AS day,
       ids.value AS skill_id,
       COUNT(*) AS n
  ${INJECTED_IDS}
   AND NOT ${ESCALATED_MATCH}
   AND ${CONTINUED_MATCH}
 GROUP BY day, skill_id`;

interface CountRow {
  day: string;
  skill_id: string;
  n: number;
}

/**
 * Run one of the two queries. `windows` is the number of `+ ?` window bounds the statement
 * carries - `node:sqlite` refuses numbered placeholder reuse, so each one is bound in turn.
 */
function rowsOf(sql: string, from: number, to: number, windows: number): CountRow[] {
  const window = SKILL_LIMITS.outcomeWindowMs;
  const params = [from, to, ...Array.from({ length: windows }, () => window)];
  return queryAll<CountRow>(sql, params);
}

/**
 * The deltas of one window as plain rows, exported so a test can pin the query plan.
 *
 * A skill id that is not a string (a damaged `detail_json`) is dropped rather than counted
 * against a nonsense key.
 */
export function readSkillOutcomeRows(from: number, to: number): SkillOutcomeDelta[] {
  const merged = new Map<string, SkillOutcomeDelta>();
  const entryOf = (day: string, skillId: string): SkillOutcomeDelta => {
    const key = `${day}\u0000${skillId}`;
    const found = merged.get(key);
    if (found) return found;
    const created: SkillOutcomeDelta = { day, skillId, escalated: 0, continued: 0 };
    merged.set(key, created);
    return created;
  };
  for (const row of rowsOf(ESCALATED_SQL, from, to, 1)) {
    if (typeof row.skill_id !== 'string' || row.skill_id.length === 0) continue;
    entryOf(String(row.day), row.skill_id).escalated = Number(row.n);
  }
  for (const row of rowsOf(CONTINUED_SQL, from, to, 2)) {
    if (typeof row.skill_id !== 'string' || row.skill_id.length === 0) continue;
    entryOf(String(row.day), row.skill_id).continued = Number(row.n);
  }
  return [...merged.values()];
}

/** The last three UTC days, oldest first, plus the half-open bound the queries scan. */
function windowOf(now: number): { from: number; to: number; days: string[] } {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const from = today - 2 * DAY_MS;
  const days = [0, 1, 2].map((offset) =>
    new Date(from + offset * DAY_MS).toISOString().slice(0, 10),
  );
  return { from, to: today + DAY_MS, days };
}

/**
 * Recompute `escalated` / `continued` for the last three UTC days.
 *
 * Three days rather than the capability plane's two: one missed beat (a busy database, a
 * restart inside the window) would otherwise leave that day at zero forever, and the extra day
 * is the cheapest possible retry margin (spec E §4.1.3).
 *
 * Never throws: the maintenance beat runs every step in one object literal, so an exception
 * here would take the retention prunes with it (spec E §4.1.4 / AC-E-04).
 *
 * @returns the number of (day, skill) rows that carry a non-zero count
 */
export function rollupSkillOutcomes(now: number = Date.now()): number {
  try {
    const { from, to, days } = windowOf(now);
    const rows = readSkillOutcomeRows(from, to).filter(
      (row) => row.escalated > 0 || row.continued > 0,
    );
    withTransaction(() => {
      for (const day of days) {
        execute(
          'UPDATE skill_usage_daily SET escalated = 0, continued = 0 WHERE source = ? AND day = ?',
          [SKILL_OUTCOME_SOURCE, day],
        );
      }
      for (const row of rows) upsertSkillOutcomeDaily(row);
    });
    return rows.length;
  } catch (error) {
    console.warn(
      '[skills] outcome rollup failed:',
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}
