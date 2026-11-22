import { notFound, ok, withAdmin } from '@/lib/api-helpers';
import { listEvents } from '@/lib/billing/events';
import { billingGuard } from '@/lib/billing/http';
import { getOrder } from '@/lib/billing/orders';
import { toAdminOrderRow } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** One order with its audit events. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    return billingGuard(() => {
      const order = getOrder(id);
      if (!order) return notFound('order not found');
      return ok({
        order: toAdminOrderRow(order),
        events: listEvents({ orderId: id, limit: 50 }).events,
      });
    });
  });
}
