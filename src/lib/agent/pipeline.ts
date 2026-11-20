import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { assignArm, hasWorkLeft, recordEffect } from '@/lib/agent/effect/arm';
import { assembleInjection, type Assembly } from '@/lib/agent/inject/assemble';
import type { BudgetPlan } from '@/lib/agent/inject/budget';
import type { ReviewLine } from '@/lib/agent/inject/blocks';
import { injectEnvelope } from '@/lib/agent/inject/tail';
import { AGENT_HEADER, AGENT_LIMITS } from '@/lib/agent/limits';
import { detectMemoryCommand, saveMemoryCommand } from '@/lib/agent/memory/commands';
import { finishAgentTurn } from '@/lib/agent/pipeline-finish';
import { planPreflightTicket, type PreflightDeps } from '@/lib/agent/pipeline-preflight';
import { resolveAgentPlan } from '@/lib/agent/policy';
import { getPrefs } from '@/lib/agent/prefs';
import { observeInjection } from '@/lib/agent/placement-watch';
import { pendingReviews, type PendingReview } from '@/lib/agent/reflection/pending';
import { recordSkip } from '@/lib/agent/skips';
import { tapResponse } from '@/lib/agent/tap';
import type { AgentTurn, PreflightTicket } from '@/lib/agent/turn-types';
import {
  type AgentPlan,
  type NeutralConversation,
  type Protocol,
  type SkipReason,
} from '@/lib/agent/types';

type Json = Record<string, unknown>;

export interface BeginInput {
  protocol: Protocol;
  request: Request;
  body: Json;
  apiKeyId: string | null;
  ownerUserId: string | null;
  conversationHint: string | null;
}

export type { AgentTurn, PreflightTicket };

const IDENTITY_TAP = (response: Response): Response => response;
const HINT_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function passthrough(body: Json): AgentTurn {
  return { active: false, body, applied: null, tap: IDENTITY_TAP, preflight: null };
}

let lastErrorAt = 0;

/** At most one console line a minute: a broken table must not flood the log per request. */
function reportFailure(scope: string, error: unknown): void {
  const now = Date.now();
  if (now - lastErrorAt < 60_000) return;
  lastErrorAt = now;
  console.error(`[agent] ${scope} failed; request forwarded unchanged:`, error instanceof Error ? error.message : error);
}

export function readConversationHint(request: Request): string | null {
  const raw = request.headers.get('x-aragon-conversation')?.trim() ?? '';
  return HINT_PATTERN.test(raw) ? raw : null;
}

function reviewLineOf(entry: PendingReview): ReviewLine {
  return { text: entry.text, turn: entry.turn, label: entry.fastLabel };
}

function commandNotice(result: ReturnType<typeof saveMemoryCommand>): string | null {
  if (result.status === 'saved') {
    return `The gateway saved the text after the command to the user's memory as ${result.id}. Confirm in one short sentence.`;
  }
  return result.status === 'secret' ? 'The text looked like a secret and was not saved.' : null;
}

function runMemoryCommand(plan: AgentPlan, conv: NeutralConversation, config: AgentConfig): string | null {
  if (!plan.features.memory || !config.memory.explicitCommands) return null;
  if (!getPrefs(plan.userId).explicitCommands) return null;
  const text = detectMemoryCommand(conv);
  if (!text) return null;
  const result = saveMemoryCommand(plan.userId, plan.keyId, text, { perUserCap: config.memory.perUserCap });
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: plan.userId,
      apiKeyId: plan.keyId,
      modelId: plan.modelKey,
      kind: 'command',
      status: result.status === 'saved' ? 'ok' : 'failed',
      reason: result.status === 'secret' ? 'AGENT_SECRET_DETECTED' : null,
      detail: result.status === 'saved' ? { memoryId: result.id, reused: result.reused } : {},
    },
  });
  return commandNotice(result);
}

/** Take the pending review for this conversation, recording why a stale one was dropped. */
function takeReview(plan: AgentPlan, convKey: string | null, conv: NeutralConversation): PendingReview | null {
  if (!plan.features.reflection || !convKey) return null;
  const taken = pendingReviews().take(convKey, conv);
  if ('entry' in taken) return taken.entry;
  if (taken.dropped !== 'none') {
    bookkeeping().push({
      kind: 'run',
      run: {
        userId: plan.userId,
        apiKeyId: plan.keyId,
        modelId: plan.modelKey,
        kind: 'reflection',
        status: 'dropped',
        reason: taken.dropped,
        conversationKey: convKey,
      },
    });
  }
  return null;
}

/** What one injection carried: counts only, so nothing identifying reaches headers or logs. */
export interface AppliedCounts {
  review: boolean;
  genes: number;
  memories: number;
  guidance: number;
}

/** `r1o2g3m1`: reflection, guidance, gene and memory counts, zero segments omitted. */
export function appliedCode(counts: AppliedCounts): string | null {
  const { review, genes, memories, guidance } = counts;
  const code = [
    review ? 'r1' : '',
    guidance > 0 ? `o${guidance}` : '',
    genes > 0 ? `g${genes}` : '',
    memories > 0 ? `m${memories}` : '',
  ].join('');
  return code.length > 0 ? code : null;
}

function waitSegment(waitedMs: number): string {
  return `wait=${Math.max(0, Math.round(waitedMs))}`;
}

/** `reflection; guidance=1; gene=2; memory=3`: counts only, never ids, content or model names. */
export function headerValue(counts: AppliedCounts, waitedMs: number | null = null): string | null {
  const parts = [
    counts.review ? 'reflection' : '',
    counts.guidance > 0 ? `guidance=${counts.guidance}` : '',
    counts.genes > 0 ? `gene=${counts.genes}` : '',
    counts.memories > 0 ? `memory=${counts.memories}` : '',
    waitedMs === null ? '' : waitSegment(waitedMs),
  ];
  const value = parts.filter(Boolean).join('; ');
  return value.length > 0 ? value : null;
}

interface InjectionOutcome {
  body: Json;
  applied: string | null;
  header: string | null;
  /** The envelope really went into the body (a notice-only envelope has no `applied` code). */
  injected: boolean;
  /** The review that rode along; it counts as delivered only once the upstream answered 2xx. */
  reviewRunId: string | null;
}

const NOT_INJECTED = { applied: null, header: null, injected: false, reviewRunId: null } as const;

/** Put a taken review back for the next request; a preflight review was already spent. */
function parkAgain(review: PendingReview | null): void {
  if (review && !review.ephemeral) pendingReviews().restore(review);
}

function inject(
  input: BeginInput,
  plan: AgentPlan,
  conv: NeutralConversation,
  config: AgentConfig,
  review: PendingReview | null,
): InjectionOutcome {
  const notice = runMemoryCommand(plan, conv, config);
  const assembly = assembleInjection({
    plan,
    conv,
    config,
    review: review ? reviewLineOf(review) : null,
    notice,
  });
  const { text, plan: budget } = assembly.composition;
  const none: InjectionOutcome = { ...NOT_INJECTED, body: input.body };
  if (text === null) {
    parkAgain(review);
    return none;
  }
  const placed = injectEnvelope(input.protocol, input.body, text, plan.placement);
  if (!placed.ok) {
    recordSkip(placed.reason === 'no_user_tail' ? 'no_user_tail' : 'already_injected', plan);
    parkAgain(review);
    return none;
  }
  const counts: AppliedCounts = {
    review: budget.review,
    genes: budget.genes.length,
    memories: budget.memories.length,
    guidance: budget.guidance.length,
  };
  recordInjection(plan, assembly, budget);
  return {
    body: placed.body,
    applied: appliedCode(counts),
    header: headerValue(counts),
    injected: true,
    reviewRunId: budget.review && review ? review.runId : null,
  };
}

function recordInjection(plan: AgentPlan, assembly: Assembly, budget: BudgetPlan): void {
  bookkeeping().push({
    kind: 'served',
    userId: plan.userId,
    geneIds: budget.genes.map((gene) => gene.id),
    memoryIds: budget.memories.map((memory) => memory.id),
    guidanceIds: budget.guidance.map((entry) => entry.id),
    at: Date.now(),
  });
  const titles = new Map(assembly.guidance.map((entry) => [entry.id, entry.title]));
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: plan.userId,
      apiKeyId: plan.keyId,
      modelId: plan.modelKey,
      kind: 'inject',
      status: 'ok',
      conversationKey: null,
      detail: {
        genes: budget.genes,
        memories: budget.memories,
        review: budget.review,
        ...(budget.guidance.length > 0
          ? {
              guidance: budget.guidance.map((entry) => ({
                id: entry.id,
                title: (titles.get(entry.id) ?? '').slice(0, 120),
                always: entry.always,
              })),
            }
          : {}),
        degraded: budget.degraded,
        units: budget.units,
        partial: assembly.partial,
      },
    },
  });
}

/** The advice reached the model only if the upstream accepted the request (spec P3-8, RV3-4). */
function markDelivered(plan: AgentPlan, outcome: InjectionOutcome): void {
  if (!outcome.reviewRunId) return;
  bookkeeping().push({ kind: 'delivered', userId: plan.userId, runId: outcome.reviewRunId });
}

function buildTurn(
  input: BeginInput,
  plan: AgentPlan,
  conv: NeutralConversation,
  review: PendingReview | null,
  outcome: InjectionOutcome,
): AgentTurn {
  const convKey = conversationKey(input.apiKeyId ?? '', conv, input.conversationHint);
  const config = loadAgentConfig();
  return {
    active: true,
    body: outcome.body,
    applied: outcome.applied,
    preflight: null,
    tap(response, stream) {
      const wrapped = tapResponse(
        response,
        { protocol: input.protocol, stream, applied: outcome.header },
        (turnOutcome) => {
          try {
            const failedStatus = turnOutcome.status < 200 || turnOutcome.status >= 300;
            if (failedStatus) parkAgain(review);
            else markDelivered(plan, outcome);
            observeInjection(plan, outcome.injected, turnOutcome.status);
            finishAgentTurn({ plan, conv, convKey, outcome: turnOutcome, config });
          } catch (error) {
            reportFailure('finish', error);
          }
        },
      );
      return wrapped;
    },
  };
}

interface TurnParts {
  input: BeginInput;
  plan: AgentPlan;
  conv: NeutralConversation;
  config: AgentConfig;
}

/** Inject (fail-open) and wrap the result in a turn; `waitedMs` is set by preflight only. */
function composeTurn(
  parts: TurnParts,
  review: PendingReview | null,
  waitedMs: number | null,
): AgentTurn {
  const { input, plan, conv, config } = parts;
  let outcome: InjectionOutcome = { ...NOT_INJECTED, body: input.body };
  try {
    outcome = inject(input, plan, conv, config, review);
  } catch (error) {
    reportFailure('inject', error);
    recordSkip('inject_error', plan);
    parkAgain(review);
  }
  if (waitedMs !== null) {
    const header = [outcome.header, waitSegment(waitedMs)].filter(Boolean).join('; ');
    outcome = { ...outcome, header };
  }
  return buildTurn(input, plan, conv, review, outcome);
}

function preflightDeps(parts: TurnParts): PreflightDeps {
  return {
    compose: (review, waitedMs) => composeTurn(parts, review, waitedMs),
    passthrough: () => passthrough(parts.input.body),
  };
}

/**
 * The only entry point the relay calls (spec 5.1): decide, retrieve, compose and place the
 * injection. Never throws; any failure forwards the request unchanged. When the answer is
 * `PASSTHROUGH` (`active: false`) the body is the caller's own object, no tap is installed and
 * nothing was read beyond the plan: that is invariant I-1, "all off means exactly as before".
 */
export function beginAgentTurn(input: BeginInput): AgentTurn {
  try {
    const config = loadAgentConfig();
    const modelKey = typeof input.body.model === 'string' ? input.body.model : '';
    if (!input.apiKeyId || modelKey.length === 0) {
      const reason: SkipReason = input.ownerUserId ? 'model_not_enabled' : 'no_subject';
      if (config.enabled) skipCounters().record(reason);
      return passthrough(input.body);
    }
    const headerOff = input.request.headers.get(AGENT_HEADER)?.trim().toLowerCase() === 'off';
    const planned = resolveAgentPlan(
      { keyId: input.apiKeyId, ownerUserId: input.ownerUserId, modelKey, headerOff },
      config,
    );
    if (!planned.ok) {
      skipCounters().record(planned.reason);
      return passthrough(input.body);
    }
    const conv = parseConversation(input.protocol, input.body);
    if (!conv) {
      recordSkip('no_conversation', null);
      return passthrough(input.body);
    }
    const convKey = conversationKey(input.apiKeyId, conv, input.conversationHint);
    const { plan, arm } = assignArm(planned.plan, config, convKey);
    recordEffect(plan, conv, arm);
    if (arm === 'holdout' && !hasWorkLeft(plan)) return passthrough(input.body);
    const parts: TurnParts = { input, plan, conv, config };
    if (plan.reflection.mode === 'preflight') {
      // Preflight reviews in the request itself; a review parked by an earlier mode is left to
      // expire rather than consumed and overwritten.
      const ticket = planPreflightTicket({ plan, conv, convKey, config }, preflightDeps(parts));
      if (ticket) return { ...passthrough(input.body), active: true, preflight: ticket };
      return composeTurn(parts, null, null);
    }
    return composeTurn(parts, takeReview(plan, convKey, conv), null);
  } catch (error) {
    reportFailure('plan', error);
    skipCounters().record('plan_error');
    return passthrough(input.body);
  }
}
