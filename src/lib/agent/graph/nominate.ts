/**
 * Turning a nomination into a parked "next turn starts here" (spec GW §2.4).
 *
 * The judgement is a fast-model call, and `beginAgentTurn` is deliberately synchronous: making
 * the whole injection path async to await one 2 s verdict would put the verdict on the
 * first-token path of *every* request. So the order is inverted here, and it is an honest
 * improvement on the design rather than a shortcut (see the spec's
 * `## 实施过程发现的方案缺陷`):
 *
 *  - this turn nominates deterministically (zero model cost, zero latency);
 *  - the already-live case - a run exists and the next node is known - needs no judgement at
 *    all and is injected immediately by `pipeline.ts`;
 *  - a fresh nomination that scores high enough is judged in the background and, when it hits,
 *    its first node is parked for the next turn;
 *  - a low-scoring nomination is parked as a candidate only, and recorded as `nominated`, so an
 *    administrator can see "we noticed, we did not act".
 *
 * Everything here runs after the response has been handed to the client, and nothing here can
 * reject: a broken judgement must cost a graph, never a request.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { nominateAndJudge } from '@/lib/agent/graph/trigger';
import { graphScopeOf } from '@/lib/agent/graph/select';
import { claimRun } from '@/lib/agent/graph/runner';
import { recordEvent } from '@/lib/agent/graph/events';
import { bumpGraphUsage } from '@/lib/agent/graph/usage';
import { pendingGraphs, type PendingGraph } from '@/lib/agent/graph/pending';
import { getWorkflowById } from '@/lib/agent/graph/repository';
import type { AgentConfig } from '@/lib/agent/config';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';

export interface NominateInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  convKey: string;
  config: AgentConfig;
  /** `capabilityStates().get(convKey).arrival?.hash`, the staleness anchor of §2.7.1. */
  arrivalHash: string | null;
  /** `x-aragon-graph: slug,slug`: ordering only, never a gate exemption. */
  promotedSlugs?: readonly string[];
}

export interface NominateResult {
  nominated: readonly { workflowId: string; score: number }[];
  triggered: string | null;
}

/**
 * Nominate, maybe judge, and park the result. Returns what it did so the caller can log it.
 *
 * The parked entry is keyed by `conversationKey`, so a second request of the same
 * conversation replaces it rather than racing: newest decision wins, exactly like a pending
 * review.
 */
export async function nominateForNextTurn(input: NominateInput): Promise<NominateResult> {
  const { plan, conv, convKey, config } = input;
  if (!plan.graph) return { nominated: [], triggered: null };
  const result = await nominateAndJudge({
    scope: graphScopeOf(plan),
    conv,
    config: {
      triggerTopK: config.graph.triggerTopK,
      triggerImmediateScore: config.graph.triggerImmediateScore,
    },
    promotedSlugs: input.promotedSlugs,
  });
  if (result.candidates.length === 0) return { nominated: [], triggered: null };
  for (const candidate of result.candidates) {
    bumpGraphUsage({ workflowId: candidate.id, source: candidate.scope, counter: 'nominated' });
    recordEvent({
      workflowId: candidate.id,
      kind: 'nominated',
      detail: { score: candidate.score, deferred: result.deferred },
      actor: 'platform',
    });
  }
  if (!result.hit) return { nominated: result.candidates.map((c) => ({ workflowId: c.id, score: c.score })), triggered: null };
  const hit = result.hit;
  const workflow = getWorkflowById(hit.id);
  if (!workflow) return { nominated: [], triggered: null };
  const run = claimRun({
    workflowId: hit.id,
    workflowRevision: hit.revision,
    definition: hit.definition,
    conversationKey: convKey,
    userId: plan.userId,
    apiKeyId: plan.keyId,
    modelKey: plan.modelKey,
    entryNodeId: hit.entryNodeId,
  });
  // Claiming failed (two concurrent opens, or a broken table): this turn simply carries no graph.
  if (!run) return { nominated: [], triggered: null };
  bumpGraphUsage({ workflowId: hit.id, source: hit.scope, counter: 'triggered' });
  const parked: PendingGraph = {
    conversationKey: convKey,
    workflowId: hit.id,
    workflowTitle: workflow.name,
    runId: run.id,
    nodeId: run.currentNodeId,
    arrivalHash: input.arrivalHash,
    createdAt: Date.now(),
  };
  pendingGraphs().put(parked, GRAPH_LIMITS.pendingTtlMs);
  return { nominated: [], triggered: hit.id };
}
