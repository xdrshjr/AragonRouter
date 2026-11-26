import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { readRevisions, revertTo } from '@/lib/agent/graph/service';
import { toGraphDetail, toRevisionDto } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/** The last twenty versions: revision, time, actor and the note that says why it changed. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) =>
    ok(
      readRevisions({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id).map(toRevisionDto),
      200,
      NO_STORE,
    ),
  );
}

/** `{ revision }`: reverting stores a new version, so the history stays append-only. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const updated = revertTo({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id, body);
    return ok(toGraphDetail(updated), 200, NO_STORE);
  });
}
