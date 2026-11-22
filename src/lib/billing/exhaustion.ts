import { queryOne } from '@/lib/db';
import { getDefaultPlan } from './plans';
import { DAY_MS, USAGE_CYCLE_DAYS, monthStartUtc } from './pricing';

/**
 * Members whose current metering window has used up a plan limit (spec 15.3 W2-6, RW2-1).
 *
 * `plan_usage` is keyed by `(user_id, window_start)` and `window_start` is a computed value, so
 * the window has to be rebuilt in SQL exactly the way `windowStartOf` builds it in TypeScript.
 * `node:sqlite` binds every JS number as a double, so the instant is cast back to INTEGER:
 * without that the division below would be a real division and `floor` would be lost.
 * One fragment serves the overview counter and the `usage=exhausted` list filter, which keeps
 * the two from ever disagreeing.
 */

const CYCLE_MS = USAGE_CYCLE_DAYS * DAY_MS;

const LIVE_PAID =
  "s.user_id IS NOT NULL AND s.plan_id != 'free' AND (s.period_end IS NULL OR s.period_end > ?)";

/**
 * `FROM ... WHERE ...` over `users u`. Bind with {@link exhaustionParams}, in this order:
 * now, free plan id, now, now, UTC month start.
 */
export const EXHAUSTED_FROM_WHERE = `
  FROM users u
  LEFT JOIN subscriptions s ON s.user_id = u.id
  LEFT JOIN billing_plans bp
    ON bp.id = CASE WHEN ${LIVE_PAID} THEN s.plan_id ELSE ? END
  LEFT JOIN plan_usage pu
    ON pu.user_id = u.id
   AND pu.window_start = CASE WHEN ${LIVE_PAID}
         THEN s.period_start
              + (MAX(0, CAST(? AS INTEGER) - s.period_start) / ${CYCLE_MS}) * ${CYCLE_MS}
         ELSE ? END
  WHERE u.role != 'admin'
    AND ((bp.monthly_request_limit > 0 AND COALESCE(pu.requests, 0) >= bp.monthly_request_limit)
      OR (bp.monthly_token_limit > 0
          AND COALESCE(pu.input_tokens, 0) + COALESCE(pu.output_tokens, 0)
              >= bp.monthly_token_limit))`;

/** Positional parameters for {@link EXHAUSTED_FROM_WHERE}. */
export function exhaustionParams(now: number): Array<string | number> {
  const freeId = getDefaultPlan()?.id ?? 'free';
  return [now, freeId, now, now, monthStartUtc(now)];
}

/** Non-administrator members at or over a limit right now (a limit of 0 means unlimited). */
export function countExhaustedMembers(now: number = Date.now()): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n ${EXHAUSTED_FROM_WHERE}`,
    exhaustionParams(now),
  );
  return row ? Number(row.n) : 0;
}
