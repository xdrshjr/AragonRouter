import { okList, withAdmin } from '@/lib/api-helpers';
import { billingGuard, readIntParam, readLimit, readParam } from '@/lib/billing/http';
import { listOrders } from '@/lib/billing/orders';
import { toAdminOrderRow } from '@/lib/billing/views';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Orders across all users:
 * `?status=&provider=&userId=&q=&from=&to=&needsAttention=1&limit=&cursor=`.
 * `needsAttention=1` lists paid orders whose fulfilment was skipped (spec 5.3.1).
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (incoming) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const page = listOrders({
        userId: readParam(url, 'userId'),
        status: readParam(url, 'status'),
        provider: readParam(url, 'provider'),
        q: readParam(url, 'q'),
        from: readIntParam(url, 'from'),
        to: readIntParam(url, 'to'),
        needsAttention: readParam(url, 'needsAttention') === '1',
        limit: readLimit(url, 25),
        cursor: readParam(url, 'cursor'),
      });
      return okList(page.orders.map(toAdminOrderRow), page.nextCursor);
    }),
  );
}
