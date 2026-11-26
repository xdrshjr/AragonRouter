import { jsonResponse } from '@/lib/api-helpers';
import { readBody, withGraphMember } from '@/lib/agent/graph/api';
import { createPlanJob, countJobsInFlight, countJobsToday, startPlanJob } from '@/lib/agent/graph/plan-jobs';
import { graphConflict, graphValidationError, GraphError } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { loadAgentConfig } from '@/lib/agent/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/**
 * `{ intent }` → 202 `{ jobId }` (spec GW §2.8).
 *
 * Planning is one fast-model call and therefore far too slow to hold a request open. The job is
 * created here and started with `startPlanJob`, which carries its own `.catch()`: Node 22 kills
 * the process on an unhandled rejection, and a planner that throws must never do that (AC-GW-30).
 *
 * The draft it produces is *not* a graph: `apply` is the only verb that turns a draft into a row,
 * so "the model suggested something" and "the member accepted it" stay two states.
 */
export async function POST(request: Request): Promise<Response> {
  return withGraphMember(request, async (incoming, auth) => {
    if (!loadAgentConfig().graph.enabled) {
      throw new GraphError('GRAPH_DISABLED', 'graph workflows are switched off on this gateway');
    }
    const body = await readBody(incoming);
    const intent = typeof body.intent === 'string' ? body.intent.trim() : '';
    if (intent.length === 0) throw graphValidationError('intent', 'intent is required');
    if (intent.length > GRAPH_LIMITS.planIntentMax) {
      throw graphValidationError('intent', `intent is limited to ${GRAPH_LIMITS.planIntentMax} characters`);
    }
    if (countJobsInFlight(auth.user.id) >= GRAPH_LIMITS.planInFlightPerUser) {
      throw graphConflict('you already have a draft in progress');
    }
    if (countJobsToday(auth.user.id) >= GRAPH_LIMITS.planPerUserPerDay) {
      throw new GraphError('GRAPH_LIMIT_REACHED', 'you have reached the daily draft limit');
    }
    const job = createPlanJob(auth.user.id, intent);
    startPlanJob(job);
    return jsonResponse({ data: { jobId: job.id, status: job.status } }, 202, NO_STORE);
  });
}
