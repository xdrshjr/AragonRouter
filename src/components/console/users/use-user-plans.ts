'use client';

import { useEffect, useState } from 'react';
import {
  ADMIN_BILLING_MAX_LIMIT,
  PLAN_IDS,
  isAbortError,
  listAdminSubscriptions,
  type PlanId,
} from '@/components/console/api';

/** Pages read per paid plan; 5 x 100 covers 500 subscribers of one plan. */
export const USER_PLAN_MAX_PAGES = 5;

/** Who is on which paid plan, as far as it could be read. */
export interface UserPlans {
  byUser: ReadonlyMap<string, PlanId>;
  /**
   * True when every page of every paid plan was read. Only then does "not in the map" mean
   * "on the free plan"; otherwise the table shows a dash instead of guessing.
   */
  isComplete: boolean;
}

/** The plan an account is on: the map's answer, `free` when complete, `null` when unknown. */
export function planOfUser(plans: UserPlans | null, userId: string): PlanId | null {
  if (plans === null) return null;
  const known = plans.byUser.get(userId);
  if (known !== undefined) return known;
  return plans.isComplete ? 'free' : null;
}

async function readPlan(
  plan: PlanId,
  byUser: Map<string, PlanId>,
  signal: AbortSignal,
): Promise<boolean> {
  let cursor: string | null = null;
  for (let page = 0; page < USER_PLAN_MAX_PAGES; page += 1) {
    const result = await listAdminSubscriptions(
      { plan, limit: ADMIN_BILLING_MAX_LIMIT, cursor },
      signal,
    );
    for (const row of result.rows) {
      if (row.role !== 'admin') byUser.set(row.userId, row.planId);
    }
    if (result.nextCursor === null) return true;
    cursor = result.nextCursor;
  }
  return false;
}

/**
 * The plan of every account in the user list (the "Plan" column).
 *
 * `/api/admin/users` does not carry the plan, and the subscription list is the one place that
 * does, so the paid plans are read once (and again when `version` changes - after a subscription
 * was edited from the drawer). A failed read leaves `null`, which the table renders as a dash.
 */
export function useUserPlans(version: number): UserPlans | null {
  const [plans, setPlans] = useState<UserPlans | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const paid = PLAN_IDS.filter((id) => id !== 'free');
    const byUser = new Map<string, PlanId>();
    Promise.all(paid.map((plan) => readPlan(plan, byUser, controller.signal)))
      .then((flags) => {
        setPlans({ byUser, isComplete: flags.every(Boolean) });
      })
      .catch((error: unknown) => {
        if (!isAbortError(error)) setPlans(null);
      });
    return () => {
      controller.abort();
    };
  }, [version]);
  return plans;
}
