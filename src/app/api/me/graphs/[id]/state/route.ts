import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { readStateAction, setMineState } from '@/lib/agent/graph/service';
import { toGraphDetail } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * `{ action: publish | archive | enable | disable }` (spec GW §6.1).
 *
 * One route instead of four, because they all mean "change the state of this row"; publishing
 * re-validates, and that is the only gate between a draft and a graph the platform may inject.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const updated = setMineState(
      { userId: auth.user.id, isAdmin: auth.user.role === 'admin' },
      id,
      readStateAction(body.action),
    );
    return ok(toGraphDetail(updated), 200, NO_STORE);
  });
}
