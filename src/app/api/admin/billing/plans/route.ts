import { okList, withAdmin } from '@/lib/api-helpers';
import { billingGuard } from '@/lib/billing/http';
import { countSubscribersByPlan, listPlans } from '@/lib/billing/plans';
import { countUsersWithoutSubscription } from '@/lib/billing/backfill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every plan with all editable fields and its current subscriber count. */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () =>
    billingGuard(() => {
      const counts = countSubscribersByPlan();
      counts.free = countUsersWithoutSubscription();
      return okList(listPlans().map((plan) => ({ ...plan, activeSubscribers: counts[plan.id] })));
    }),
  );
}
