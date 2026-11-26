/**
 * The client surface (spec GW §6.2): what an Agent that *can* make HTTP calls may do.
 *
 * Two things are true at once here and both matter:
 *  - the client may **report** an outcome, which advances the run immediately - this is the fast
 *    path for an Agent that knows it finished step 2, and it does not need a fast model;
 *  - the client may **read** where it is, so it does not have to parse the envelope.
 *
 * Every function takes the caller's key owner id and scopes on it in SQL. A run of somebody else
 * answers "not found", never "forbidden", so the endpoint is not an existence oracle.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { graphNotFound, graphRunNotFound, graphValidationError, GraphError } from '@/lib/agent/graph/errors';
import { abandonRun, advanceRun } from '@/lib/agent/graph/advance';
import { getRun, getRunOwned, listSteps, reportStepOutcome } from '@/lib/agent/graph/runner';
import { getWorkflowById, listCandidates } from '@/lib/agent/graph/repository';
import { bumpGraphUsage } from '@/lib/agent/graph/usage';
import { recordEvent } from '@/lib/agent/graph/events';
import {
  GRAPH_CLIENT_OUTCOMES,
  type GraphClientOutcome,
  type GraphDefinition,
  type GraphRun,
  type GraphStepOutcome,
  type GraphWorkflow,
} from '@/lib/agent/graph/types';

export interface ClientScope {
  /** `api_keys.owner_user_id`; `null` for a system key, which owns nothing. */
  ownerUserId: string | null;
  tier: string;
  isAdmin: boolean;
}

/** The graphs this caller may currently trigger, scoped in SQL. */
export function listClientGraphs(scope: ClientScope, limit = 20): GraphWorkflow[] {
  if (scope.ownerUserId === null) return [];
  const rows = listCandidates({
    userId: scope.ownerUserId,
    modelKey: '',
    tier: scope.tier,
    isAdmin: scope.isAdmin,
    limit,
  });
  return rows
    .map((row) => getWorkflowById(row.id))
    .filter((workflow): workflow is GraphWorkflow => workflow !== null);
}

export function readClientRun(scope: ClientScope, runId: string): { run: GraphRun; workflow: GraphWorkflow } {
  if (scope.ownerUserId === null) throw graphRunNotFound();
  const run = getRunOwned(runId, scope.ownerUserId);
  if (!run) throw graphRunNotFound();
  const workflow = getWorkflowById(run.workflowId);
  if (!workflow) throw graphNotFound('workflow');
  return { run, workflow };
}

export function readClientTimeline(scope: ClientScope, runId: string) {
  const { run, workflow } = readClientRun(scope, runId);
  return { run, workflow, steps: listSteps(runId) };
}

/** `{outcome}` of a report: the three words a client owns, never `timeout` or `deviated`. */
export function readClientOutcome(value: unknown): GraphClientOutcome {
  if (typeof value === 'string' && (GRAPH_CLIENT_OUTCOMES as readonly string[]).includes(value)) {
    return value as GraphClientOutcome;
  }
  throw graphValidationError('outcome', `outcome must be one of ${GRAPH_CLIENT_OUTCOMES.join(', ')}`);
}

/**
 * Report one step and advance by exactly one node.
 *
 * Idempotent on `(runId, nodeId, outcome)` (AC-GW-27): the step row is written once, and a repeat
 * report of the node the run has already left answers 200 without moving anything. That is what
 * makes a retried POST safe for an Agent that does not know whether its first call arrived.
 */
export async function reportClientOutcome(input: {
  scope: ClientScope;
  runId: string;
  outcome: GraphClientOutcome;
  note?: string | null;
}): Promise<{ run: GraphRun; advanced: boolean; nodeId: string }> {
  const { run, workflow } = readClientRun(input.scope, input.runId);
  if (run.status !== 'active' && run.status !== 'pending') {
    throw new GraphError('GRAPH_RUN_FINISHED', 'this run has already finished');
  }
  const nodeId = run.currentNodeId;
  reportStepOutcome({
    runId: run.id,
    nodeId,
    outcome: input.outcome as GraphStepOutcome,
    reportedBy: 'client',
  });
  if (input.outcome !== 'ok') {
    // `blocked` / `skipped` do not move the run: the platform cannot guess which path the user
    // meant, and guessing is exactly the "free improvisation" the design forbids. The event is
    // the record, and the member sees it in the timeline.
    recordEvent({
      workflowId: run.workflowId,
      runId: run.id,
      nodeId,
      kind: 'advanced',
      detail: { reported: input.outcome, advanced: false },
      actor: 'client',
    });
    return { run, advanced: false, nodeId };
  }
  const advanced = await advanceRun({
    runId: run.id,
    workflow,
    outcome: input.outcome,
    lastUser: (input.note ?? '').slice(0, 2000),
  });
  const after = getRun(run.id) ?? run;
  if (advanced.status === 'advanced') {
    bumpGraphUsage({
      workflowId: run.workflowId,
      source: workflow.scope === 'platform' ? 'platform' : 'user',
      counter: 'advanced',
    });
  }
  return { run: after, advanced: advanced.status === 'advanced', nodeId };
}

/** Explicit give-up, `end_reason='user'`. Idempotent: closing twice answers the same row. */
export function abandonClientRun(scope: ClientScope, runId: string): GraphRun {
  const run = readClientRun(scope, runId).run;
  if (run.status === 'active' || run.status === 'pending') abandonRun(run.id);
  return getRun(run.id) ?? run;
}

/** The overall size ceiling of one client list; `GRAPH_LIMITS` owns the number. */
export { GRAPH_LIMITS };
export type { GraphDefinition };
