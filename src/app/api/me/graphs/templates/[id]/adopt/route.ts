import { ok } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { adoptOne } from '@/lib/agent/graph/service';
import { toGraphDetail } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Copy a platform template into the caller's library (spec GW §6.1, §11 question 3).
 *
 * The copy starts as a `draft` and its name is suffixed rather than rejected on a collision:
 * "use this template" is a deliberate member action, and answering 409 because a name is taken
 * would be needless friction.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) =>
    ok(toGraphDetail(adoptOne({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id)), 201, NO_STORE),
  );
}
