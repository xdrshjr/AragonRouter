import { notFound, ok, withAdmin } from '@/lib/api-helpers';
import { billingGuard, readJsonObject } from '@/lib/billing/http';
import { getOrder, markRefunded } from '@/lib/billing/orders';
import { applySubscriptionChange, getSubscription } from '@/lib/billing/subscriptions';
import { toAdminOrderRow } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Bookkeeping only: record that a paid order was refunded (the money is returned in the ZPay
 * dashboard). With `revokeSubscription` the subscription is also removed, but only when this
 * order was the user's latest fulfilment.
 */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(() => {
      if (!getOrder(id)) return notFound('order not found');
      const note =
        typeof parsed.body.note === 'string' ? parsed.body.note.slice(0, 200) : undefined;
      const order = markRefunded(
        id,
        { revokeSubscription: parsed.body.revokeSubscription === true, note },
        auth.user.id,
        (userId, orderId) => {
          if (getSubscription(userId)?.lastOrderId !== orderId) return false;
          applySubscriptionChange({
            userId,
            next: null,
            event: 'admin_revoke',
            actor: `admin:${auth.user.id}`,
            orderId,
            detail: 'refunded order',
          });
          return true;
        },
      );
      return ok({ order: toAdminOrderRow(order) });
    });
  });
}
