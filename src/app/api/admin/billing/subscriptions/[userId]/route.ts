import { ok, withAdmin } from '@/lib/api-helpers';
import { listEvents } from '@/lib/billing/events';
import { billingGuard, readJsonObject } from '@/lib/billing/http';
import { listOrders } from '@/lib/billing/orders';
import {
  getAdminSubscriptionRow,
  revokeSubscription,
  updateSubscription,
} from '@/lib/billing/subscription-admin';
import { buildUsageSnapshot } from '@/lib/billing/subscription-view';
import { toAdminOrderRow } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ userId: string }>;
}

/** One user's subscription with their latest orders and events (unknown user: 404). */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { userId } = await context.params;
    return billingGuard(() => {
      const row = getAdminSubscriptionRow(userId);
      return ok({
        subscription: row,
        orders: listOrders({ userId, limit: 20 }).orders.map(toAdminOrderRow),
        events: listEvents({ userId, limit: 50 }).events,
        usage: buildUsageSnapshot(userId),
        limits: row.limits,
      });
    });
  });
}

/**
 * Change a subscription: `{planId?, periodEnd?: number|null, extendDays?, resetUsage?, note?,
 * resolveOrderId?}`. `periodEnd` and `extendDays` are mutually exclusive.
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming, auth) => {
    const { userId } = await context.params;
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(() => ok(updateSubscription(userId, parsed.body, auth.user.id)));
  });
}

/** Revoke a subscription: back to the free plan, no refund, orders untouched. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (_incoming, auth) => {
    const { userId } = await context.params;
    return billingGuard(() => {
      revokeSubscription(userId, auth.user.id);
      return ok({ subscription: { status: 'free' } });
    });
  });
}
