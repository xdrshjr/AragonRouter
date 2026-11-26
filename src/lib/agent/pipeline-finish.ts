import type { AgentConfig } from '@/lib/agent/config';
import { reviewCatalogue } from '@/lib/agent/capability/duty';
import { detectCapabilityGap } from '@/lib/agent/capability/gap';
import { insertRun } from '@/lib/agent/runs';
import { agentQueue } from '@/lib/agent/queue';
import { detectLearnSignals } from '@/lib/agent/learn/signals';
import { runLearning, type LearnJob } from '@/lib/agent/learn/run';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { decideReview } from '@/lib/agent/reflection/reviewer';
import { runReview, type ReviewJob } from '@/lib/agent/reflection/run';
import { conversationStates } from '@/lib/agent/reflection/state';
import { skipCounters } from '@/lib/agent/counters';
import { recordSkip } from '@/lib/agent/skips';
import type { AgentPlan, NeutralConversation, ResolvedFastTarget, TurnOutcome } from '@/lib/agent/types';
import { recordTokens, refundCall, reserveCall, type UsageKind } from '@/lib/agent/usage';
import { finishGraphTurn } from '@/lib/agent/graph/finish';
import { nominateForNextTurn } from '@/lib/agent/graph/nominate';

export interface FinishContext {
  plan: AgentPlan;
  conv: NeutralConversation;
  convKey: string | null;
  outcome: TurnOutcome;
  config: AgentConfig;
  /** The workflow run this turn carried, when one was injected (spec GW 3.1). */
  graph?: { runId: string; workflowId: string } | null;
  /** `x-aragon-graph: slug,slug`: ordering only, never a gate exemption (spec GW 6.5). */
  graphPromoted?: readonly string[];
  /** The conversation arrival hash the parked decision is anchored to (spec GW 2.7.1). */
  arrivalHash?: string | null;
}

function quotaFor(plan: AgentPlan, kind: UsageKind, config: AgentConfig): number {
  if (plan.isAdmin) return 0;
  return kind === 'fast' ? config.quotas.fastCallsPerUserPerDay : config.quotas.learnPerUserPerDay;
}

/** Reserve one call; administrators and `limit = 0` are never counted. */
function reserve(plan: AgentPlan, kind: UsageKind, config: AgentConfig): boolean {
  return reserveCall(plan.userId, kind, quotaFor(plan, kind, config));
}

/** Reserve one fast-model call for a review (administrators and `limit = 0` are free). */
export function reserveFastCall(plan: AgentPlan, config: AgentConfig): boolean {
  return reserve(plan, 'fast', config);
}

/** Give a reserved fast-model call back (the triage never reached the model). */
export function refundFastCall(plan: AgentPlan, config: AgentConfig): void {
  refund(plan, 'fast', config);
}

function refund(plan: AgentPlan, kind: UsageKind, config: AgentConfig): void {
  if (quotaFor(plan, kind, config) > 0) refundCall(plan.userId, kind);
}

/** The previous turn's tool results contained a failure (shared with preflight). */
export function lastToolFailed(conv: NeutralConversation): boolean {
  for (let index = conv.messages.length - 1; index >= 0; index -= 1) {
    const message = conv.messages[index];
    if (message && message.toolResults.length > 0) return message.toolResults.some((r) => r.isError);
  }
  return false;
}

function safeInsertRun(run: Parameters<typeof insertRun>[0]): void {
  try {
    insertRun(run);
  } catch (error) {
    console.error('[agent] unable to write an activity row:', error instanceof Error ? error.message : error);
  }
}

/**
 * The advice is only parked for the conversation's next request: `delivered` flips to true once
 * that request reached the upstream (spec P3-8), and `expiresAt` tells "still waiting" from "never".
 */
function adviceDetail(text: string, ttlSec: number): Record<string, unknown> {
  return { advice: text.slice(0, 600), delivered: false, expiresAt: Date.now() + ttlSec * 1000 };
}

/** Activity-row detail of the capability question: ids only, never the reviewer's wording. */
export function needsDetail(result: { needs: readonly string[]; invalidNeeds: number }): Record<string, unknown> {
  return {
    ...(result.needs.length > 0 ? { needs: [...result.needs] } : {}),
    ...(result.invalidNeeds > 0 ? { invalidNeeds: result.invalidNeeds } : {}),
  };
}

function enqueueReview(context: FinishContext, fast: ResolvedFastTarget, turn: number): void {
  const { plan, conv, convKey, outcome, config } = context;
  if (!convKey) return;
  const states = conversationStates();
  const before = states.get(convKey);
  states.update(convKey, { inFlight: true, reviews: before.reviews + 1, lastReviewTurn: turn });
  const job: ReviewJob = {
    userId: plan.userId,
    keyId: plan.keyId,
    modelKey: plan.modelKey,
    conversationKey: convKey,
    conv,
    outcome,
    turn,
    fast: fast,
    settings: plan.reflection,
    timeoutMs: config.fast.timeoutMs,
    catalogue: reviewCatalogue(plan, config),
  };
  const base = { userId: plan.userId, apiKeyId: plan.keyId, modelId: plan.modelKey, conversationKey: convKey, turn };
  agentQueue().enqueue({
    kind: 'reflection',
    userId: plan.userId,
    onDrop: (reason) => {
      refund(plan, 'fast', config);
      states.update(convKey, { inFlight: false });
      safeInsertRun({ ...base, kind: 'reflection', status: 'dropped', reason });
    },
    run: async () => {
      try {
        const result = await runReview(job);
        recordTokens(plan.userId, 'fast', result.inputTokens, result.outputTokens);
        const isAdvice = result.status === 'advice' && result.text !== null;
        if (result.invalidNeeds > 0) skipCounters().record('capability_need_invalid');
        safeInsertRun({
          ...base,
          ...(isAdvice && result.runId ? { id: result.runId } : {}),
          kind: 'reflection',
          status: result.status,
          reason: result.reason,
          fastLabel: fast.label,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          latencyMs: result.latencyMs,
          detail: {
            ...(result.text ? adviceDetail(result.text, plan.reflection.ttlSec) : {}),
            ...needsDetail(result),
          },
        });
      } finally {
        states.update(convKey, { inFlight: false });
      }
    },
  });
}

function considerReview(context: FinishContext): void {
  const { plan, conv, convKey, outcome, config } = context;
  if (!plan.features.reflection || !plan.fast || !convKey) return;
  // Preflight owns reviewing for this model: a conversation is never reviewed both ways.
  if (plan.reflection.mode === 'preflight') return;
  const states = conversationStates();
  const decision = decideReview({
    settings: plan.reflection,
    conv,
    outcome,
    state: states.get(convKey),
    lastToolFailed: lastToolFailed(conv),
  });
  if (!decision.review) return;
  if (!reserve(plan, 'fast', config)) {
    recordSkip('quota_exhausted', plan);
    return;
  }
  enqueueReview(context, plan.fast, decision.turn);
}

function enqueueLearning(context: FinishContext, fast: ResolvedFastTarget, signals: LearnJob['signals']): void {
  const { plan, conv, convKey, outcome, config } = context;
  const states = conversationStates();
  const turn = conv.assistantTurns + 1;
  if (convKey) states.update(convKey, { lastLearnTurn: turn });
  const job: LearnJob = {
    userId: plan.userId,
    keyId: plan.keyId,
    modelKey: plan.modelKey,
    conversationKey: convKey ?? '',
    conv,
    outcome,
    signals,
    fast,
    modes: plan.learning,
    limits: {
      probationDays: config.gene.probationDays,
      genePerUserCap: config.gene.perUserCap,
      memoryPerUserCap: config.memory.perUserCap,
      maxTokens: AGENT_LIMITS.learnOutputTokens,
      timeoutMs: config.fast.timeoutMs,
    },
  };
  const base = { userId: plan.userId, apiKeyId: plan.keyId, modelId: plan.modelKey, conversationKey: convKey, turn };
  agentQueue().enqueue({
    kind: 'learn',
    userId: plan.userId,
    onDrop: (reason) => {
      refund(plan, 'learn', config);
      safeInsertRun({ ...base, kind: 'learn', status: 'dropped', reason });
    },
    run: async () => {
      const result = await runLearning(job);
      recordTokens(plan.userId, 'learn', result.inputTokens, result.outputTokens);
      const useful = result.created + result.reinforced > 0;
      const status = result.status === 'ok' ? (useful ? 'ok' : 'empty') : result.status;
      safeInsertRun({
        ...base,
        kind: 'learn',
        status,
        fastLabel: fast.label,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        detail: { proposals: result.proposals, created: result.created, reinforced: result.reinforced, dropped: result.dropped },
      });
    },
  });
}

function considerLearning(context: FinishContext): void {
  const { plan, conv, convKey, outcome, config } = context;
  const wants = plan.learning.gene !== 'off' || plan.learning.memory !== 'off';
  if (!wants || !plan.fast) return;
  const signals = detectLearnSignals(conv, outcome);
  if (signals.length === 0) return;
  const turn = conv.assistantTurns + 1;
  const last = convKey ? conversationStates().get(convKey).lastLearnTurn : 0;
  if (last > 0 && turn - last < AGENT_LIMITS.learnGapTurns) return;
  if (!reserve(plan, 'learn', config)) {
    recordSkip('quota_exhausted', plan);
    return;
  }
  enqueueLearning(context, plan.fast, signals);
}

/** A refusal such as "I can't generate images" parks a need; it costs no model call. */
function considerGap(context: FinishContext): void {
  const { plan, conv, convKey, outcome, config } = context;
  try {
    detectCapabilityGap({ plan, conv, convKey, outcome, config });
  } catch (error) {
    console.error('[agent] capability gap detection failed:', error instanceof Error ? error.message : error);
  }
}

/**
 * Called once per finished response (spec 5.1 `finishAgentTurn`): decide whether this turn
 * deserves a background review and/or a learning pass and queue them. A turn that was cut off,
 * aborted or answered with an error is never reviewed or learned from.
 */
/**
 * The graph half of a finished turn (spec GW 3.1): advance the live run, or nominate for the
 * next one.
 *
 * Both branches are fire-and-forget **with an explicit `.catch()`** (AC-GW-30): the response
 * has already been handed to the client, Node kills the process on an unhandled rejection, and
 * a graph is never a reason to take the gateway down. Exactly one branch runs per turn: a turn
 * that carried a run advances it, and a turn that carried none looks for one to start.
 */
function considerGraph(context: FinishContext): void {
  const { plan, conv, convKey, outcome, config } = context;
  if (!plan.graph || !convKey) return;
  if (context.graph) {
    void finishGraphTurn(
      {
        runId: context.graph.runId,
        workflowId: context.graph.workflowId,
        conversationKey: convKey,
        replyTail: outcome.textTail,
        arrivalHash: context.arrivalHash ?? null,
        outcome,
      },
      plan,
      config,
    ).catch((error: unknown) => {
      console.warn('[graph] advancing a run failed:', error instanceof Error ? error.message : error);
    });
    return;
  }
  void nominateForNextTurn({
    plan,
    conv,
    convKey,
    config,
    arrivalHash: context.arrivalHash ?? null,
    promotedSlugs: context.graphPromoted ?? [],
  }).catch((error: unknown) => {
    console.warn('[graph] nomination failed:', error instanceof Error ? error.message : error);
  });
}

export function finishAgentTurn(context: FinishContext): void {
  const { outcome } = context;
  const ok = outcome.complete && !outcome.aborted && outcome.status >= 200 && outcome.status < 300;
  if (!ok) return;
  considerReview(context);
  considerLearning(context);
  considerGap(context);
  considerGraph(context);
}
