import { fail, ok, withAuth } from '@/lib/api-helpers';
import { billingGuard, readJsonObject } from '@/lib/billing/http';
import { cancelOwnSubscription } from '@/lib/billing/subscription-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Give up the rest of the paid period and return to the free plan (no refund). */
export async function POST(request: Request): Promise<Response> {
  return withAuth(request, async (incoming, context) => {
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    if (parsed.body.confirm !== true) return fail('confirm: true is required', 400);
    return billingGuard(() => {
      cancelOwnSubscription(context.user.id);
      return ok({ subscription: { status: 'free' } });
    });
  });
}
