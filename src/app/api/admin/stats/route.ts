import { listCapabilityPoolAlerts } from '@/lib/alerts/capability-evaluator';
import { ok, withAdmin } from '@/lib/api-helpers';
import { listPoolAlerts } from '@/lib/provider-credentials';
import { computeStats, normalizeStatsRange } from '@/lib/stats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C7: dashboard statistics.
 * `totals.requests` is a `COUNT(*)` over the same window as `series`, so it always
 * matches the number of `request_logs` rows in the range. `poolAlerts` lists enabled
 * providers whose key pool is low or depleted, then the media upstreams in the same state
 * (those carry a `capabilityId`).
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const url = new URL(request.url);
    const range = normalizeStatsRange(url.searchParams.get('range'));
    const poolAlerts = [...listPoolAlerts(), ...listCapabilityPoolAlerts()];
    return ok({ ...computeStats(range), poolAlerts });
  });
}
