import { ok } from '@/lib/api-helpers';
import { publicPlanCatalogue } from '@/lib/billing/subscription-view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public plan catalogue (no session). Deliberately free of the payment mode and of every
 * internal field: a public endpoint must not announce that simulated payment is on (RV-8).
 */
export async function GET(): Promise<Response> {
  return ok(publicPlanCatalogue());
}
