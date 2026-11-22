import { ok, withAdmin } from '@/lib/api-helpers';
import { billingGuard, readJsonObject } from '@/lib/billing/http';
import { updatePlan, type PlanPatch } from '@/lib/billing/plans';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Edit a plan. A price change never touches running subscriptions; limit changes apply to every
 * subscriber at once; a tier change re-projects `users.tier`. The free plan stays free and not
 * purchasable (`free_plan_immutable_field`).
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(() =>
      ok(updatePlan(id, parsed.body as PlanPatch, `admin:${auth.user.id}`)),
    );
  });
}
