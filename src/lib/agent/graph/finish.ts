/**
 * What happens to a workflow run *after* the upstream accepted the request (spec GW §2.7).
 *
 * This module is the one place that owns the sequence, so `pipeline.ts` stays a wiring file and
 * the order is testable in isolation:
 *
 *   1. the inspector judges "did that step get done?" (fast model, structured, fail-closed);
 *   2. `advanceRun` moves at most one node, on a conditional update;
 *   3. the node the next turn should execute is parked, so it is injected next time.
 *
 * Every step is inside one `try/catch`: a graph must never be able to turn a successful answer
 * into a failed request. A throw here is logged and counted, and the run is simply left where
 * it was.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { inspectStep } from '@/lib/agent/graph/inspector';
import { advanceRun } from '@/lib/agent/graph/advance';
import { getRun } from '@/lib/agent/graph/runner';
import { pendingGraphs, type PendingGraph } from '@/lib/agent/graph/pending';
import { recordEvent } from '@/lib/agent/graph/events';
import { getWorkflowById } from '@/lib/agent/graph/repository';
import type { AgentConfig } from '@/lib/agent/config';
import type { AgentPlan, TurnOutcome } from '@/lib/agent/types';

export interface FinishedGraphTurn {
  runId: string;
  workflowId: string;
  conversationKey: string;
  /** The tail of what the model answered; the inspector's rubric is the node's `doneWhen`. */
  replyTail: string;
  arrivalHash: string | null;
  outcome: TurnOutcome;
}

/**
 * One finished turn of a live run.
 *
 * Returns the node parked for the next turn, or `null` when the run ended, did not advance, or
 * anything failed. Never throws and never rejects.
 */
export async function finishGraphTurn(
  turn: FinishedGraphTurn,
  plan: AgentPlan,
  config: AgentConfig,
): Promise<PendingGraph | null> {
  try {
    const run = getRun(turn.runId);
    if (!run || run.status !== 'active') return null;
    const workflow = getWorkflowById(turn.workflowId);
    if (!workflow) return null;
    const node = workflow.definition.nodes.find((entry) => entry.id === run.currentNodeId);
    if (!node) return null;

    const verdict = await inspectStep({
      node,
      replyTail: turn.replyTail.slice(0, GRAPH_LIMITS.instructionChars * 2),
    });
    recordEvent({
      workflowId: turn.workflowId,
      runId: turn.runId,
      nodeId: node.id,
      kind: 'advanced',
      detail: { stage: 'inspected', done: verdict.done, confidence: verdict.confidence },
      actor: 'platform',
    });
    // Not done: the run stays on this node, and the door stays open for a client that reports.
    if (!verdict.done) return null;

    const advanced = await advanceRun({
      runId: turn.runId,
      workflow,
      outcome: verdict.outcome,
      lastUser: turn.replyTail.slice(0, 2000),
    });
    if (advanced.status !== 'advanced') return null;
    const parked: PendingGraph = {
      conversationKey: turn.conversationKey,
      workflowId: turn.workflowId,
      workflowTitle: workflow.name,
      runId: turn.runId,
      nodeId: advanced.to,
      arrivalHash: turn.arrivalHash,
      createdAt: Date.now(),
    };
    if (advanced.completed) return null;
    pendingGraphs().put(parked, GRAPH_LIMITS.pendingTtlMs);
    return parked;
  } catch (error) {
    recordEvent({
      workflowId: turn.workflowId,
      runId: turn.runId,
      kind: 'advance_error',
      detail: { stage: 'finish' },
      actor: 'platform',
    });
    console.warn('[graph] finishing a turn failed:', error instanceof Error ? error.message : error);
    void plan;
    void config;
    return null;
  }
}
