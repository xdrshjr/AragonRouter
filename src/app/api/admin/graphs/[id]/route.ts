import { ok } from '@/lib/api-helpers';
import { readOptionalBody, withGraphAdmin } from '@/lib/agent/graph/api';
import { deleteAny, patchAny, readAny } from '@/lib/agent/graph/admin';
import { toGraphDetail } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/** Read any graph, either scope. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphAdmin(request, (incoming) => ok(toGraphDetail(readAny(id)), 200, NO_STORE));
}

/** Patch any graph. The optimistic lock applies here too: an administrator sees the same 409. */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphAdmin(request, async (incoming, auth) => {
    const body = await readOptionalBody(incoming);
    return ok(toGraphDetail(patchAny({ userId: auth.user.id }, id, body)), 200, NO_STORE);
  });
}

/** Delete any graph. Runs and events of it stay, exactly as on the member surface. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphAdmin(request, (incoming, auth) => {
    deleteAny({ userId: auth.user.id }, id);
    return new Response(null, { status: 204, headers: NO_STORE });
  });
}
