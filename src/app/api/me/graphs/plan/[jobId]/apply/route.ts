import { ok } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { getJob, markApplied } from '@/lib/agent/graph/plan-jobs';
import { createGraph } from '@/lib/agent/graph/crud';
import { graphConflict, graphNotFound, GraphError } from '@/lib/agent/graph/errors';
import { toGraphDetail } from '@/lib/agent/graph/view';
import { countOwnedGraphs } from '@/lib/agent/graph/repository';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ jobId: string }>;
}

/**
 * The **only** path from a validated draft to a real row (spec GW §2.8, AC-GW-29).
 *
 * It lands as a `draft`, never as `published`: the member still has to look at it and press
 * publish, which is the same two-step the console imposes on a hand-written graph. Applying the
 * same job twice answers the first copy rather than making a second one.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { jobId } = await params;
  return withGraphMember(request, (incoming, auth) => {
    const job = getJob(auth.user.id, jobId);
    if (!job) throw graphNotFound('plan job');
    if (job.status !== 'succeeded' || !job.draft) {
      throw new GraphError('GRAPH_CONFLICT', 'this draft is not ready');
    }
    if (countOwnedGraphs(auth.user.id) >= GRAPH_LIMITS.perUserCap) {
      throw graphConflict('you already hold the maximum number of graphs');
    }
    const created = createGraph(
      { userId: auth.user.id, isAdmin: auth.user.role === 'admin', actor: 'agent', scope: 'user' },
      {
        // The intent's first line makes a usable default name; the member renames it in the editor.
        name: job.intent.split(/\r?\n/)[0]?.slice(0, GRAPH_LIMITS.nameMax) || 'Workflow',
        description: '',
        definition: job.draft,
      },
    );
    markApplied(job.id, created.id);
    return ok(toGraphDetail(created), 201, NO_STORE);
  });
}
