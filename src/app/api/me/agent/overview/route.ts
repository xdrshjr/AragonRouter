import { ok } from '@/lib/api-helpers';
import { withAgentMember } from '@/lib/agent/http';
import { overviewDto } from '@/lib/agent/member-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Counts, this week's activity, the last five runs and the models that are on for the member. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (_incoming, auth) => ok(overviewDto(auth.user.id)));
}
