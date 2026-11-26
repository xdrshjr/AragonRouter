import { ok } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { readTemplates } from '@/lib/agent/graph/service';
import { toGraphSummary } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/**
 * Published platform templates, pinned first (spec GW §6.1).
 *
 * The list is summaries, not details: a template's text is only handed over when a member adopts
 * it, and adopting copies rather than references, so a later platform edit never rewrites
 * somebody's live workflow mid-conversation.
 */
export async function GET(request: Request): Promise<Response> {
  return withGraphMember(request, (incoming, auth) =>
    ok(readTemplates({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }).map(toGraphSummary), 200, NO_STORE),
  );
}
