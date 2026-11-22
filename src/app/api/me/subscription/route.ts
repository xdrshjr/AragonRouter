import { ok, withAuth } from '@/lib/api-helpers';
import { billingGuard } from '@/lib/billing/http';
import { buildMySubscription } from '@/lib/billing/subscription-view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The caller's plan, usage, limits, allowed actions and any pending order. */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (_incoming, context) =>
    billingGuard(() => ok(buildMySubscription(context.user.id))),
  );
}
