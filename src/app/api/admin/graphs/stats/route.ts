import { ok } from '@/lib/api-helpers';
import { withGraphAdmin } from '@/lib/agent/graph/api';
import { stats } from '@/lib/agent/graph/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function readDays(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 7;
  return Math.min(180, Math.max(1, Math.trunc(parsed)));
}

/**
 * Trigger / completion / abandonment / budget-drop rates and the busiest graphs (spec GW §6.3).
 *
 * Every number comes from `graph_usage_daily`, which carries no user id: this endpoint can be
 * shown to anybody without leaking who ran what.
 */
export async function GET(request: Request): Promise<Response> {
  return withGraphAdmin(request, (incoming) => {
    const days = readDays(new URL(incoming.url).searchParams.get('days'));
    return ok(stats(days), 200, NO_STORE);
  });
}
