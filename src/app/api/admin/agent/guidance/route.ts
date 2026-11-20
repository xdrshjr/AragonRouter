import { ok } from '@/lib/api-helpers';
import { readBody, withAgentAdmin } from '@/lib/agent/http';
import { createGuidanceAs, guidanceListView } from '@/lib/agent/guidance/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every organization guidance entry (at most 100, so no paging) plus the pool settings. */
export async function GET(request: Request): Promise<Response> {
  return withAgentAdmin(request, () => ok(guidanceListView()));
}

/** Publish one entry; `409` on a duplicate or when the 100 entry limit is reached. */
export async function POST(request: Request): Promise<Response> {
  return withAgentAdmin(request, async (incoming, auth) => {
    const item = createGuidanceAs(auth.user.id, await readBody(incoming));
    return ok({ item }, 201);
  });
}
