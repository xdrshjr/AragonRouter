import { ok } from '@/lib/api-helpers';
import { withAgentMember } from '@/lib/agent/http';
import { listInbox } from '@/lib/agent/learn/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Candidate genes and pending memories the router learned, newest first. */
export async function GET(request: Request): Promise<Response> {
  return withAgentMember(request, (incoming, auth) => {
    const raw = Number(new URL(incoming.url).searchParams.get('limit') ?? 50);
    const limit = Number.isInteger(raw) ? Math.min(100, Math.max(1, raw)) : 50;
    return ok(listInbox(auth.user.id, limit));
  });
}
