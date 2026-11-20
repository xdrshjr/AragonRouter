import { loadAgentConfig, type AgentConfig } from '@/lib/agent/config';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { conversationKey } from '@/lib/agent/digest/key';
import { parseConversation } from '@/lib/agent/digest/messages';
import { assembleInjection } from '@/lib/agent/inject/assemble';
import type { ReviewLine } from '@/lib/agent/inject/blocks';
import { injectEnvelope } from '@/lib/agent/inject/tail';
import { AGENT_HEADER, AGENT_LIMITS } from '@/lib/agent/limits';
import { detectMemoryCommand, saveMemoryCommand } from '@/lib/agent/memory/commands';
import { finishAgentTurn } from '@/lib/agent/pipeline-finish';
import { resolveAgentPlan } from '@/lib/agent/policy';
import { getPrefs } from '@/lib/agent/prefs';
import { pendingReviews, type PendingReview } from '@/lib/agent/reflection/pending';
import { recordSkip } from '@/lib/agent/skips';
import { tapResponse } from '@/lib/agent/tap';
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

/** The result of looking at one request; `PASSTHROUGH` is the "nothing happened" value. */
export interface AgentTurn {
  /** False: the body is the caller's own object and the response must not be wrapped. */
  active: boolean;
  body: Json;
  /** Compact code for `request_logs.agent_applied` (`r1g2m3`); `null` when nothing was injected. */
  applied: string | null;
  tap(response: Response, stream: boolean): Response;
}

const IDENTITY_TAP = (response: Response): Response => response;
const HINT_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function passthrough(body: Json): AgentTurn {
  return { active: false, body, applied: null, tap: IDENTITY_TAP };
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

/** `r1g2m3`: reflection, gene and memory counts, zero segments omitted. */
export function appliedCode(review: boolean, genes: number, memories: number): string | null {
  const code = `${review ? 'r1' : ''}${genes > 0 ? `g${genes}` : ''}${memories > 0 ? `m${memories}` : ''}`;
  return code.length > 0 ? code : null;
}

/** `reflection; gene=2; memory=3`: counts only, never ids, content or model names. */
export function headerValue(review: boolean, genes: number, memories: number): string | null {
  const parts = [review ? 'reflection' : '', genes > 0 ? `gene=${genes}` : '', memories > 0 ? `memory=${memories}` : ''];
  const value = parts.filter(Boolean).join('; ');
  return value.length > 0 ? value : null;
}

interface InjectionOutcome {
  body: Json;
  applied: string | null;
  header: string | null;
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
  const none: InjectionOutcome = { body: input.body, applied: null, header: null };
  if (text === null) {
    if (review) pendingReviews().restore(review);
    return none;
  }
  const placed = injectEnvelope(input.protocol, input.body, text, config.inject.placement);
  if (!placed.ok) {
    recordSkip(placed.reason === 'no_user_tail' ? 'no_user_tail' : 'already_injected', plan);
    if (review) pendingReviews().restore(review);
    return none;
  }
  const genes = budget.genes.length;
  const memories = budget.memories.length;
  bookkeeping().push({
    kind: 'served',
    userId: plan.userId,
    geneIds: budget.genes.map((gene) => gene.id),
    memoryIds: budget.memories.map((memory) => memory.id),
    at: Date.now(),
  });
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
        degraded: budget.degraded,
        units: budget.units,
        partial: assembly.partial,
      },
    },
  });
  return {
    body: placed.body,
    applied: appliedCode(budget.review, genes, memories),
    header: headerValue(budget.review, genes, memories),
  };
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
    tap(response, stream) {
      const wrapped = tapResponse(
        response,
        { protocol: input.protocol, stream, applied: outcome.header },
        (turnOutcome) => {
          try {
            const failedStatus = turnOutcome.status < 200 || turnOutcome.status >= 300;
            if (failedStatus && review) pendingReviews().restore(review);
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
    const { plan } = planned;
    const conv = parseConversation(input.protocol, input.body);
    if (!conv) {
      recordSkip('no_conversation', null);
      return passthrough(input.body);
    }
    const convKey = conversationKey(input.apiKeyId, conv, input.conversationHint);
    const review = takeReview(plan, convKey, conv);
    let outcome: InjectionOutcome = { body: input.body, applied: null, header: null };
    try {
      outcome = inject(input, plan, conv, config, review);
    } catch (error) {
      reportFailure('inject', error);
      recordSkip('inject_error', plan);
      if (review) pendingReviews().restore(review);
    }
    return buildTurn(input, plan, conv, review, outcome);
  } catch (error) {
    reportFailure('plan', error);
    skipCounters().record('plan_error');
    return passthrough(input.body);
  }
}
