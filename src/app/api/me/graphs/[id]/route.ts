import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { deleteMine, patchMine, readMine } from '@/lib/agent/graph/service';
import { toGraphDetail } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/** Read one graph in full, `definition` included: this is what the editor opens. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) =>
    ok(toGraphDetail(readMine({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id)), 200, NO_STORE),
  );
}

/**
 * A partial update. `definition` present means "replace it whole"; `revision` is required, so a
 * second editor holding a stale revision gets 409 instead of silently overwriting (AC-GW-08).
 */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const updated = patchMine({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id, body);
    return ok(toGraphDetail(updated), 200, NO_STORE);
  });
}

/** Always 204. The runs and the events of this graph stay: they are the evidence. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) => {
    deleteMine({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id);
    return new Response(null, { status: 204, headers: NO_STORE });
  });
}
