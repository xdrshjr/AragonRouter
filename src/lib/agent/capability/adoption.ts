import { execute, queryAll, withTransaction } from '@/lib/db';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { isCapabilityId } from '@/lib/media/types';

/**
 * Adoption (spec CA 5.12): was a placed capability block followed by a real call? A placement
 * counts as followed when, within 30 minutes of it, a request of the same key to the same
 * capability succeeded. This is an upper bound (the Agent might have called anyway, spec OQ-7),
 * which is why the dashboard shows it next to, never instead of, the number of hints.
 *
 * Pure aggregate SQL over `agent_runs` and `request_logs`: no user id is stored anywhere.
 */
const DAY_MS = 86_400_000;

interface FollowedRow {
  day: string;
  capability: string;
  source: string | null;
  followed: number;
}

const FOLLOWED_SQL = `
SELECT date(r.created_at / 1000, 'unixepoch') AS day,
       ids.value AS capability,
       json_extract(r.detail_json, '$.capability.sources[' || ids.key || ']') AS source,
       COUNT(*) AS followed
  FROM agent_runs r, json_each(r.detail_json, '$.capability.ids') AS ids
 WHERE r.kind = 'inject'
   AND r.created_at >= ? AND r.created_at < ?
   AND json_valid(r.detail_json)
   AND r.api_key_id IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM request_logs l
      WHERE l.api_key_id = r.api_key_id
        AND l.capability = ids.value
        AND l.status < 400
        AND l.created_at > r.created_at
        AND l.created_at <= r.created_at + ?)
 GROUP BY day, capability, source`;

/** The start of the UTC day containing `now`, and of the day before it. */
function windowOf(now: number): { from: number; to: number; days: string[] } {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const from = today - DAY_MS;
  const days = [new Date(from), new Date(today)].map((date) => date.toISOString().slice(0, 10));
  return { from, to: today + DAY_MS, days };
}

/**
 * Recompute `followed` for yesterday and today. Idempotent: the window is zeroed first and then
 * set from the query, so running it twice, or after a restart, gives the same numbers.
 *
 * @returns the number of (day, capability, source) rows that now carry a non-zero count.
 */
export function rollupAdoption(now: number = Date.now()): number {
  const { from, to, days } = windowOf(now);
  const rows = queryAll<FollowedRow>(FOLLOWED_SQL, [from, to, CAPABILITY_LIMITS.adoptionWindowMs]);
  const usable = rows.filter((row) => isCapabilityId(row.capability) && row.source !== null);
  withTransaction(() => {
    for (const day of days) {
      execute('UPDATE agent_capability_daily SET followed = 0 WHERE day = ?', [day]);
    }
    for (const row of usable) {
      execute(
        `INSERT INTO agent_capability_daily (day, capability, source, hints, followed, unmet)
         VALUES (?, ?, ?, 0, ?, 0)
         ON CONFLICT (day, capability, source) DO UPDATE SET followed = excluded.followed`,
        [row.day, row.capability, row.source, Number(row.followed)],
      );
    }
  });
  return usable.length;
}
