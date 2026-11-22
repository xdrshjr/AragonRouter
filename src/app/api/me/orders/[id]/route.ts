import { notFound, ok, withAuth } from '@/lib/api-helpers';
import { billingGuard } from '@/lib/billing/http';
import { cancelOrder, getOrderForUser } from '@/lib/billing/orders';
import { refreshPendingOrder } from '@/lib/billing/settle';
import { buildSubscriptionState } from '@/lib/billing/subscription-view';
import { toOrderView, toPayInstruction } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * One of the caller's orders. Polling a pending ZPay order also asks the gateway (throttled),
 * so a delayed notification never leaves the page waiting. Someone else's order is a 404.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAuth(request, async (_incoming, auth) => {
    const { id } = await context.params;
    return billingGuard(async () => {
      const found = getOrderForUser(id, auth.user.id);
      if (!found) return notFound('order not found');
      const order = await refreshPendingOrder(found);
      return ok({
        order: toOrderView(order),
        ...(order.status === 'pending' ? { pay: toPayInstruction(order) } : {}),
        ...(order.status === 'paid' ? { subscription: buildSubscriptionState(auth.user.id) } : {}),
      });
    });
  });
}

/** Cancel a pending order; a finished one answers 409 `order_not_cancellable`. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAuth(request, async (_incoming, auth) => {
    const { id } = await context.params;
    return billingGuard(() => {
      const found = getOrderForUser(id, auth.user.id);
      if (!found) return notFound('order not found');
      return ok({ order: toOrderView(cancelOrder(found)) });
    });
  });
}
