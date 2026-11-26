import { ok } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { readRunTimeline } from '@/lib/agent/graph/service';
import { toRunTimeline } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ runId: string }>;
}

/**
 * One run's timeline (spec GW §6.1): the current node plus every step with its outcome, who
 * reported it and how long it took.
 *
 * `reported_by` is the interesting column: "the client said done" and "the platform judged it
 * done" are different facts, and the timeline is where a member can see the difference.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { runId } = await params;
  return withGraphMember(request, (incoming, auth) => {
    const { run, workflow, steps } = readRunTimeline({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, runId);
    return ok(toRunTimeline(run, workflow, steps), 200, NO_STORE);
  });
}
