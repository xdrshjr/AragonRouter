import { fail, notFound, ok, withAuth } from '@/lib/api-helpers';
import { billingGuard, readJsonObject } from '@/lib/billing/http';
import { completeMockOrder } from '@/lib/billing/mock-pay';
import { getOrderForUser } from '@/lib/billing/orders';
import { buildSubscriptionState } from '@/lib/billing/subscription-view';
import { toOrderView } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** The simulated cashier: `{outcome:'success'|'fail'}` for one of the caller's mock orders. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return withAuth(request, async (incoming, auth) => {
    const { id } = await context.params;
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    const outcome = parsed.body.outcome;
    if (outcome !== 'success' && outcome !== 'fail') {
      return fail("outcome must be 'success' or 'fail'", 400);
    }
    return billingGuard(() => {
      const found = getOrderForUser(id, auth.user.id);
      if (!found) return notFound('order not found');
      const order = completeMockOrder(found, outcome);
      return ok({
        order: toOrderView(order),
        ...(order.status === 'paid' ? { subscription: buildSubscriptionState(auth.user.id) } : {}),
      });
    });
  });
}
