import { ok } from '@/lib/api-helpers';
import { readBody, withGraphAdmin } from '@/lib/agent/graph/api';
import { setAnyState } from '@/lib/agent/graph/admin';
import { readStateAction } from '@/lib/agent/graph/service';
import { toGraphDetail } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Publish / archive / enable / disable any graph, including a platform template (spec GW §6.3).
 *
 * "Force disable" is the emergency brake for a poisoned template (R-GW-1): it stops the graph
 * from being nominated without destroying it, so the audit trail stays intact.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphAdmin(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    return ok(toGraphDetail(setAnyState({ userId: auth.user.id }, id, readStateAction(body.action))), 200, NO_STORE);
  });
}
