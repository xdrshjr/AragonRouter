import { ok } from '@/lib/api-helpers';
import { withAgentMember } from '@/lib/agent/http';
import { inboxCountFor } from '@/lib/agent/inbox-count';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The sidebar badge: how many learned items wait for the member's decision. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (_incoming, auth) => ok(inboxCountFor(auth.user.id)));
}
