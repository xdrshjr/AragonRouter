import { jsonResponse } from '@/lib/api-helpers';
import { withGraphAdmin } from '@/lib/agent/graph/api';
import { readAllRuns } from '@/lib/agent/graph/admin';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function readLimit(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 50;
  return Math.min(GRAPH_LIMITS.runRowsMax, Math.max(1, Math.trunc(parsed)));
}

/**
 * Site-wide runs (spec GW §6.3): id, graph, user id, verdict, step count and latency.
 *
 * Deliberately no `current_node_id` title and no definition: an administrator needs to answer
 * "is this feature healthy", not "what did this member say". The member's own timeline has the
 * rest, and it is the member's to read.
 */
export async function GET(request: Request): Promise<Response> {
  return withGraphAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    return jsonResponse({ data: readAllRuns(readLimit(params.get('limit')), params.get('cursor')) }, 200, NO_STORE);
  });
}
