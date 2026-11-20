import { ok } from '@/lib/api-helpers';
import { withAgentMember } from '@/lib/agent/http';
import { memberGuidanceView } from '@/lib/agent/guidance/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The organization guidance that applies to this member. Read-only: there is no write here. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (_incoming, auth) => ok(memberGuidanceView(auth.user.id)));
}
