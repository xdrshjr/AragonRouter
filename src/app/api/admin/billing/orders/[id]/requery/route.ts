import { notFound, ok, withAdmin } from '@/lib/api-helpers';
import { billingGuard } from '@/lib/billing/http';
import { getOrder } from '@/lib/billing/orders';
import { requeryOrder } from '@/lib/billing/settle';
import { buildSubscriptionState } from '@/lib/billing/subscription-view';
import { toAdminOrderRow } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Ask ZPay again and settle through the same idempotent path as the notification. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (_incoming, auth) => {
    const { id } = await context.params;
    return billingGuard(async () => {
      const found = getOrder(id);
      if (!found) return notFound('order not found');
      const result = await requeryOrder(found, auth.user.id);
      return ok({
        order: toAdminOrderRow(result.order),
        changed: result.changed,
        ...(result.changed ? { subscription: buildSubscriptionState(found.userId) } : {}),
      });
    });
  });
}
