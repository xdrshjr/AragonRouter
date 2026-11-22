import { ok, withAdmin } from '@/lib/api-helpers';
import { billingGuard } from '@/lib/billing/http';
import { buildBillingOverview } from '@/lib/billing/overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Subscribers per plan, expiring soon, pending orders, 30-day revenue (real and mock apart). */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => billingGuard(() => ok(buildBillingOverview())));
}
