import { queryAll, queryOne, withTransaction } from '@/lib/db';
import { readSetting, writeSetting } from '@/lib/settings';
import { listPlans } from './plans';
import { DAY_MS } from './pricing';
import { applySubscriptionChange } from './subscriptions';
import type { BillingPlan, PlanId } from './types';

/**
 * One-off migration of existing members (spec PD-8, 12.1): nobody may lose access or be cut
 * off just because billing was switched on. Idempotent and marked by a settings key (not by
 * "the table is empty", so emptying it later never triggers a second backfill).
 */

export const BACKFILL_DONE_KEY = 'billing.backfill_done';

const BASELINE: Record<string, PlanId> = { basic: 'free', standard: 'basic', premium: 'advanced' };

interface Candidate {
  id: string;
  tier: string;
  requests: number;
  tokens: number;
}

/** First plan, from `baseline` upward, that holds the user's last-30-day usage. */
export function pickBackfillPlan(
  plans: BillingPlan[],
  baseline: PlanId,
  usage: { requests: number; tokens: number },
): BillingPlan | null {
  const ordered = [...plans].sort((a, b) => a.sortOrder - b.sortOrder);
  const start = Math.max(
    0,
    ordered.findIndex((plan) => plan.id === baseline),
  );
  const fits = (plan: BillingPlan): boolean =>
    (plan.monthlyRequestLimit === 0 || plan.monthlyRequestLimit >= usage.requests) &&
    (plan.monthlyTokenLimit === 0 || plan.monthlyTokenLimit >= usage.tokens);
  const candidates = ordered.slice(start);
  return candidates.find(fits) ?? ordered.find((plan) => plan.id === 'enterprise') ?? null;
}

function loadCandidates(now: number): Candidate[] {
  return queryAll<Candidate>(
    `SELECT u.id AS id, u.tier AS tier,
            COALESCE(m.requests, 0) AS requests, COALESCE(m.tokens, 0) AS tokens
       FROM users u
       LEFT JOIN (
         SELECT k.owner_user_id AS owner, COUNT(*) AS requests,
                SUM(COALESCE(l.input_tokens, 0) + COALESCE(l.output_tokens, 0)) AS tokens
           FROM request_logs l JOIN api_keys k ON k.id = l.api_key_id
          WHERE l.created_at >= ? AND l.status < 400 AND k.owner_user_id IS NOT NULL
          GROUP BY k.owner_user_id
       ) m ON m.owner = u.id
      WHERE u.role != 'admin'
        AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)`,
    [now - 30 * DAY_MS],
  );
}

/**
 * Give every existing non-admin without a subscription the plan that matches their tier and
 * recent usage (permanent, `source='legacy'`). Free-baseline users who fit the free plan get no
 * row at all. Safe to call on every boot.
 *
 * @returns how many subscription rows were created.
 */
export function backfillLegacySubscriptions(now: number = Date.now()): number {
  if (readSetting(BACKFILL_DONE_KEY) === '1') return 0;
  const plans = listPlans();
  if (plans.length === 0) return 0;
  let created = 0;
  withTransaction(() => {
    for (const user of loadCandidates(now)) {
      const baseline = BASELINE[user.tier] ?? 'free';
      const plan = pickBackfillPlan(plans, baseline, {
        requests: Number(user.requests),
        tokens: Number(user.tokens),
      });
      if (!plan || plan.id === 'free') continue;
      applySubscriptionChange(
        {
          userId: user.id,
          next: {
            planId: plan.id,
            source: 'legacy',
            periodStart: now,
            periodEnd: null,
            pricePaidCents: 0,
            note: 'migrated from the account tier',
          },
          event: 'legacy_backfill',
          actor: 'system',
          detail: `tier ${user.tier}; 30d requests ${user.requests}, tokens ${user.tokens}`,
        },
        now,
      );
      created += 1;
    }
    writeSetting(BACKFILL_DONE_KEY, '1');
  });
  return created;
}

/** Used by tests and the overview: are there users the backfill has not covered? */
export function countUsersWithoutSubscription(): number {
  const row = queryOne<{ n: number }>(
    `SELECT COUNT(*) AS n FROM users u
      WHERE u.role != 'admin' AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)`,
  );
  return row ? Number(row.n) : 0;
}
