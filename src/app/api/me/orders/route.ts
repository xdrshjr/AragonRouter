import { ok, okList, withAuth } from '@/lib/api-helpers';
import { createOrder } from '@/lib/billing/create-order';
import { billingGuard, readJsonObject, readLimit, readParam } from '@/lib/billing/http';
import { listOrders } from '@/lib/billing/orders';
import { resolveClientIp } from '@/lib/billing/providers';
import { toOrderView } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The caller's own orders, newest first (`limit` default 20, max 50). */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (incoming, context) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const page = listOrders({
        userId: context.user.id,
        status: readParam(url, 'status'),
        limit: Math.min(50, readLimit(url, 20) ?? 20),
        cursor: readParam(url, 'cursor'),
      });
      return okList(page.orders.map(toOrderView), page.nextCursor);
    }),
  );
}

/** Create an order (replacing any pending one) and return the payment instructions. */
export async function POST(request: Request): Promise<Response> {
  return withAuth(request, async (incoming, context) => {
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(async () => {
      const created = await createOrder({
        user: context.user,
        planId: parsed.body.planId,
        periods: parsed.body.periods ?? 1,
        payType: parsed.body.payType,
        device: parsed.body.device,
        clientIp: resolveClientIp(incoming),
      });
      return ok({ order: toOrderView(created.order), pay: created.pay }, 201);
    });
  });
}
