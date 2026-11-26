import { ok } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { readTriggers, writeTriggers } from '@/lib/agent/graph/service';
import { toRunDto, toTriggerDto } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

/** The keyword set the deterministic nomination scores against. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) =>
    ok(readTriggers({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id).map(toTriggerDto), 200, NO_STORE),
  );
}

/**
 * Whole-set replace.
 *
 * A per-row verb would need ids for rows the client may not have yet, and the console edits the
 * set as a list - so the list is what it sends. Values are normalised to one line and capped,
 * because they are compared against a member's conversation, not stored as prose.
 */
export async function PUT(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const rows = writeTriggers({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id, body);
    return ok(rows.map(toTriggerDto), 200, NO_STORE);
  });
}

export { toRunDto };
