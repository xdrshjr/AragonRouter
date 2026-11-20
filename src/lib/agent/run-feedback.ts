import { execute, queryAll } from '@/lib/db';
import { notFoundError } from '@/lib/agent/errors';
import { getRunOf, type AgentRun } from '@/lib/agent/runs';

export type AdviceVerdict = 'helpful' | 'noise';
export const ADVICE_VERDICTS: readonly AdviceVerdict[] = ['helpful', 'noise'] as const;

/**
 * Anonymous `?` placeholders only: `node:sqlite` rejects a reused `?1` ("column index out of
 * range"). `json_valid` keeps a damaged row from raising `malformed JSON`; it simply does not match.
 */
const SET_SQL = `UPDATE agent_runs
     SET detail_json = CASE WHEN ? IS NULL THEN json_remove(detail_json, '$.feedback')
                            ELSE json_set(detail_json, '$.feedback', ?) END
   WHERE id = ? AND user_id = ? AND kind = 'reflection' AND status = 'advice'
     AND json_valid(detail_json)`;

/**
 * Rate (or un-rate with `null`) one reflection advice of the caller's own. Somebody else's row,
 * a missing row and a row that is not advice all raise the same not-found error, so the answer
 * never reveals which ids exist.
 */
export function setAdviceFeedback(userId: string, id: string, verdict: AdviceVerdict | null): AgentRun {
  const changes = execute(SET_SQL, [verdict, verdict, id, userId]).changes;
  const run = changes > 0 ? getRunOf(userId, id) : null;
  if (!run) throw notFoundError('activity');
  return run;
}

export interface AdviceTally {
  helpful: number;
  noise: number;
  unrated: number;
}

/** Advice rows since `sinceMs` grouped by their rating, optionally for one user. */
export function adviceTallySince(sinceMs: number, userId?: string): AdviceTally {
  const scope = userId ? 'AND user_id = ?' : '';
  const params: (string | number)[] = userId ? [sinceMs, userId] : [sinceMs];
  const rows = queryAll<{ rating: string | null; n: number }>(
    `SELECT json_extract(detail_json, '$.feedback') AS rating, COUNT(*) AS n
       FROM agent_runs
      WHERE created_at >= ? AND kind = 'reflection' AND status = 'advice'
        AND json_valid(detail_json) ${scope}
      GROUP BY rating`,
    params,
  );
  const tally: AdviceTally = { helpful: 0, noise: 0, unrated: 0 };
  for (const row of rows) {
    if (row.rating === 'helpful') tally.helpful += Number(row.n);
    else if (row.rating === 'noise') tally.noise += Number(row.n);
    else tally.unrated += Number(row.n);
  }
  return tally;
}

export function readAdviceVerdict(value: unknown): AdviceVerdict | null | undefined {
  if (value === null) return null;
  return ADVICE_VERDICTS.find((verdict) => verdict === value);
}
