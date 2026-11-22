import type { AgentConfig } from '@/lib/agent/config';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { newRunId } from '@/lib/agent/ids';
import { reviewCatalogue } from '@/lib/agent/capability/duty';
import { lastToolFailed, needsDetail, reserveFastCall } from '@/lib/agent/pipeline-finish';
import type { NeedSource } from '@/lib/agent/capability/needs';
import type { AgentTurn, PreflightTicket } from '@/lib/agent/turn-types';
import type { CapabilityId } from '@/lib/media/types';
import type { PendingReview } from '@/lib/agent/reflection/pending';
import {
  enterPreflight,
  leavePreflight,
  planPreflight,
  preflightGuard,
} from '@/lib/agent/reflection/preflight';
import { runReview, type ReviewDeps, type ReviewResult } from '@/lib/agent/reflection/run';
import { conversationStates } from '@/lib/agent/reflection/state';
import { recordSkip } from '@/lib/agent/skips';
import type { AgentPlan, NeutralConversation, ResolvedFastTarget } from '@/lib/agent/types';
import { recordTokens } from '@/lib/agent/usage';

export interface PreflightContext {
  plan: AgentPlan;
  conv: NeutralConversation;
  /** The conversation key; preflight needs one to keep its per-conversation counters. */
  convKey: string | null;
  config: AgentConfig;
}

/** What the pipeline lends the ticket, so this file never imports `pipeline.ts` (no cycle). */
export interface PreflightDeps {
  /** Compose the injection (with or without the fresh advice) into a ready turn. */
  compose(
    review: PendingReview | null,
    waitedMs: number,
    needs?: ReadonlyMap<CapabilityId, NeedSource>,
  ): AgentTurn;
  /** The "nothing happened" turn for the caller's own body. */
  passthrough(): AgentTurn;
  /** Test seam for the model call and the clock; production passes nothing. */
  review?: Pick<ReviewDeps, 'callFast' | 'now'>;
  /** Millisecond clock for the waited time. */
  clock?: () => number;
}

interface Waited {
  result: ReviewResult;
  timedOut: boolean;
  aborted: boolean;
}

/**
 * The synchronous half of preflight: decide whether this request waits, and if so reserve its
 * quota and hand back a ticket. `null` means "inject now, as usual".
 */
export function planPreflightTicket(
  context: PreflightContext,
  deps: PreflightDeps,
): PreflightTicket | null {
  const { plan, conv, convKey, config } = context;
  if (!convKey || plan.reflection.mode !== 'preflight') return null;
  const decision = planPreflight({
    plan,
    conv,
    state: conversationStates().get(convKey),
    lastToolFailed: lastToolFailed(conv),
  });
  if (!decision.run) {
    if (decision.reason) recordSkip(decision.reason, plan);
    return null;
  }
  if (!reserveFastCall(plan, config)) {
    recordSkip('quota_exhausted', plan);
    return null;
  }
  const fast = plan.fast as ResolvedFastTarget;
  const run: TicketRun = { ...context, convKey, fast, turn: decision.turn };
  return { run: (signal) => runTicket(run, deps, signal) };
}

interface TicketRun extends PreflightContext {
  convKey: string;
  fast: ResolvedFastTarget;
  turn: number;
}

async function runTicket(
  run: TicketRun,
  deps: PreflightDeps,
  signal: AbortSignal | undefined,
): Promise<AgentTurn> {
  try {
    if (signal?.aborted) return abandoned(deps);
    const clock = deps.clock ?? Date.now;
    const startedAt = clock();
    const waited = await waitForReview(run, deps, signal);
    if (waited.aborted) {
      // The fast call may already have been billed even though nobody waits for it any more.
      recordTokens(run.plan.userId, 'fast', waited.result.inputTokens, waited.result.outputTokens);
      return abandoned(deps);
    }
    const waitedMs = Math.max(0, clock() - startedAt);
    const review = settle(run, waited, waitedMs);
    return composeSafely(deps, review, { waitedMs, needs: needsOf(waited) });
  } catch (error) {
    console.error('[agent] preflight failed; request forwarded unchanged:', describe(error));
    return composeSafely(deps, null, { waitedMs: 0 });
  }
}

function abandoned(deps: PreflightDeps): AgentTurn {
  skipCounters().record('preflight_aborted');
  return deps.passthrough();
}

/** The capabilities the in-request review asked for; a timed-out review asks for nothing. */
function needsOf(waited: Waited): ReadonlyMap<CapabilityId, NeedSource> {
  if (waited.timedOut) return new Map();
  return new Map(waited.result.needs.map((id) => [id, 'reflection' as const]));
}

function composeSafely(
  deps: PreflightDeps,
  review: PendingReview | null,
  extra: { waitedMs: number; needs?: ReadonlyMap<CapabilityId, NeedSource> },
): AgentTurn {
  const { waitedMs, needs } = extra;
  try {
    return deps.compose(review, waitedMs, needs);
  } catch (error) {
    console.error('[agent] preflight injection failed:', describe(error));
    try {
      return deps.compose(null, waitedMs, needs);
    } catch {
      return deps.passthrough();
    }
  }
}

/**
 * Run the one review under a timer of our own. Using the fast call's built-in timeout instead
 * would classify a slow answer as a channel failure and feed the shared breaker, so a handful of
 * slow preflights would also stop learning and background reviews. An abort is not a transient
 * failure, so the breaker never hears about this timer (spec P2-5.3).
 */
async function waitForReview(
  run: TicketRun,
  deps: PreflightDeps,
  signal: AbortSignal | undefined,
): Promise<Waited> {
  const { plan, conv, convKey, config, turn, fast } = run;
  const controller = new AbortController();
  let timedOut = false;
  const limit = Math.min(config.fast.preflightTimeoutMs, config.fast.timeoutMs);
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limit);
  const onClientAbort = (): void => controller.abort();
  signal?.addEventListener('abort', onClientAbort, { once: true });
  const states = conversationStates();
  const before = states.get(convKey);
  states.update(convKey, { inFlight: true, reviews: before.reviews + 1, lastReviewTurn: turn });
  enterPreflight();
  try {
    const result = await runReview(
      {
        userId: plan.userId,
        keyId: plan.keyId,
        modelKey: plan.modelKey,
        conversationKey: convKey,
        conv,
        outcome: null,
        turn,
        fast,
        settings: plan.reflection,
        timeoutMs: config.fast.timeoutMs,
        signal: controller.signal,
        catalogue: reviewCatalogue(plan, config),
      },
      { ...deps.review, store: null, needs: null },
    );
    return { result, timedOut, aborted: signal?.aborted === true };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onClientAbort);
    states.update(convKey, { inFlight: false });
    leavePreflight();
  }
}

/** Book the finished review (usage, activity row, guard) and return the advice to inject. */
function settle(run: TicketRun, waited: Waited, waitedMs: number): PendingReview | null {
  const { plan, convKey, turn, fast } = run;
  const { result, timedOut } = waited;
  const status = timedOut ? 'timeout' : result.status;
  const adviceTaken = !timedOut && result.status === 'advice' && Boolean(result.text);
  const runId = result.runId ?? newRunId();
  const createdAt = Date.now();
  preflightGuard(fast.label).record(timedOut);
  recordTokens(plan.userId, 'fast', result.inputTokens, result.outputTokens);
  bookkeeping().push({
    kind: 'run',
    run: {
      ...(adviceTaken ? { id: runId } : {}),
      userId: plan.userId,
      apiKeyId: plan.keyId,
      modelId: plan.modelKey,
      kind: 'reflection',
      status,
      reason: timedOut ? 'timeout' : result.reason,
      fastLabel: fast.label,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: result.latencyMs,
      conversationKey: convKey,
      turn,
      detail: {
        mode: 'preflight',
        waitedMs,
        ...(result.text ? { advice: result.text.slice(0, 600) } : {}),
        ...needsDetail(result),
        // A preflight advice is consumed by this very request, so "not delivered" is final now.
        ...(adviceTaken ? { delivered: false, expiresAt: createdAt } : {}),
      },
    },
  });
  if (!adviceTaken || !result.text) return null;
  return {
    conversationKey: convKey,
    prefixCount: 0,
    prefixHash: '',
    text: result.text,
    turn,
    fastLabel: fast.label,
    runId,
    createdAt,
    ephemeral: true,
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
