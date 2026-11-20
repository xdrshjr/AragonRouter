import { execute, queryAll } from '@/lib/db';
import { AgentError, notFoundError } from '@/lib/agent/errors';
import { getRunOf, type AgentRun } from '@/lib/agent/runs';

/** Whether the model ever saw a reflection advice (spec P3-8). */
export type AdviceDelivery = 'delivered' | 'waiting' | 'undelivered' | 'legacy';

/**
 * The one place that turns an advice row's `detail` into a delivery state; the activity DTO, the
 * feedback route and the tally all use it. `legacy` rows pre-date the flag and stay rateable.
 */
export function adviceDelivery(detail: Readonly<Record<string, unknown>>, now: number = Date.now()): AdviceDelivery {
  const { delivered, expiresAt } = detail;
  if (delivered === true) return 'delivered';
  if (delivered !== false) return 'legacy';
  return typeof expiresAt === 'number' && expiresAt > now ? 'waiting' : 'undelivered';
}

const NOT_RATEABLE: Record<'waiting' | 'undelivered', { reason: string; message: string }> = {
  waiting: { reason: 'awaiting_delivery', message: 'the advice has not reached the model yet' },
  undelivered: { reason: 'not_delivered', message: 'the advice never reached the model' },
};

function assertRateable(run: AgentRun | null): void {
  if (!run || run.kind !== 'reflection' || run.status !== 'advice') return;
  const state = adviceDelivery(run.detail);
  if (state === 'waiting' || state === 'undelivered') {
    const { reason, message } = NOT_RATEABLE[state];
    throw new AgentError('AGENT_CONFLICT', message, { reason });
  }
}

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
  if (verdict !== null) assertRateable(getRunOf(userId, id));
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
        AND json_valid(detail_json)
        AND COALESCE(json_extract(detail_json, '$.delivered'), 1) = 1 ${scope}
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
