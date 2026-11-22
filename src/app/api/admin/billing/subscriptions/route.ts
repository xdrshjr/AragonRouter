import { ok, okList, withAdmin } from '@/lib/api-helpers';
import { billingGuard, readJsonObject, readLimit, readParam } from '@/lib/billing/http';
import { grantSubscription, listSubscriptions } from '@/lib/billing/subscription-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Users with their plan:
 * `?plan=&status=active|free|expired|expiring|permanent&q=&usage=exhausted&limit=&cursor=`.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (incoming) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const page = listSubscriptions({
        plan: readParam(url, 'plan'),
        status: readParam(url, 'status'),
        q: readParam(url, 'q'),
        usage: readParam(url, 'usage'),
        limit: readLimit(url, 25),
        cursor: readParam(url, 'cursor'),
      });
      return okList(page.rows, page.nextCursor);
    }),
  );
}

/** Grant a subscription to a member: `{userId, planId, periodEnd: number|null, note?}`. */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming, auth) => {
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(() => ok(grantSubscription(parsed.body as never, auth.user.id), 201));
  });
}
