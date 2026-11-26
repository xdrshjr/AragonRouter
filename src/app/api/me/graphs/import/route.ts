import { ok } from '@/lib/api-helpers';
import { readCappedJson, withGraphMember } from '@/lib/agent/graph/api';
import { importOne } from '@/lib/agent/graph/service';
import { toGraphDetail } from '@/lib/agent/graph/view';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/**
 * `{filename, content}` → a new draft graph (spec GW §6.1).
 *
 * The body is read through the shared capped reader, so a 100 MB paste is refused before it is
 * parsed; the content itself is validated field by field *and* as a whole by `validateGraph`,
 * because a graph only means something when its nodes, edges and entry agree.
 */
export async function POST(request: Request): Promise<Response> {
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readCappedJson(incoming, GRAPH_LIMITS.importBytesMax + 8192);
    const created = importOne({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, body);
    return ok(toGraphDetail(created), 201, NO_STORE);
  });
}
