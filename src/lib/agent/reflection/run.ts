import { splitNeedLine } from '@/lib/agent/capability/need-line';
import { needStore, type NeedStore } from '@/lib/agent/capability/needs';
import { buildReviewDigest } from '@/lib/agent/digest/digest';
import { buildFrames } from '@/lib/agent/digest/frames';
import { prefixHash } from '@/lib/agent/digest/key';
import { callFastModel } from '@/lib/agent/fast/call';
import type { FastCallInput, FastCallResult } from '@/lib/agent/fast/types';
import { newRunId } from '@/lib/agent/ids';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { normalizeCritique } from '@/lib/agent/reflection/critique';
import { pendingReviews, type PendingReviewStore } from '@/lib/agent/reflection/pending';
import { buildReviewSystem } from '@/lib/agent/reflection/prompt';
import { recordFastCall, recordReview } from '@/lib/trace/capture';
import type { TraceRecorder } from '@/lib/trace/recorder';
import type { CapabilityId } from '@/lib/media/types';
import type {
  NeutralConversation,
  ReflectionSettings,
  ResolvedFastTarget,
  TurnOutcome,
} from '@/lib/agent/types';

export interface ReviewJob {
  userId: string;
  keyId: string;
  modelKey: string;
  conversationKey: string;
  conv: NeutralConversation;
  /** `null` is a preflight review: it happens before any response exists. */
  outcome: TurnOutcome | null;
  turn: number;
  fast: ResolvedFastTarget;
  settings: ReflectionSettings;
  timeoutMs: number;
  signal?: AbortSignal;
  /** The capabilities this member can use now: when present the reviewer is also asked the capability question. */
  catalogue?: readonly CapabilityId[];
  /** C-TRACE: the request's collector, when the review runs inside a captured request. */
  trace?: TraceRecorder | null;
}

export interface ReviewDeps {
  callFast?: (input: FastCallInput) => Promise<FastCallResult>;
  now?: () => number;
  /** `undefined`: the process-wide store; `null`: do not park the advice (preflight uses it at once). */
  store?: PendingReviewStore | null;
  /** Same contract for the capability needs: `undefined` = the process-wide store, `null` = none. */
  needs?: NeedStore | null;
}

export interface ReviewResult {
  status: 'ok' | 'advice' | 'empty' | 'failed' | 'timeout';
  reason: string | null;
  text: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
  /** Set when advice was stored, so the pipeline can link the activity row. */
  runId: string | null;
  /** Capabilities the reviewer asked for on its `NEED:` line (catalogue ids only). */
  needs: CapabilityId[];
  /** Ids on that line that were unknown, repeated or over the limit. */
  invalidNeeds: number;
}

/**
 * One review: digest -> fast model -> normalise -> park advice for the conversation's next
 * request. It writes neither `agent_runs` nor usage: the pipeline owns that bookkeeping.
 */
export async function runReview(job: ReviewJob, deps: ReviewDeps = {}): Promise<ReviewResult> {
  const callFast = deps.callFast ?? callFastModel;
  const now = deps.now ?? Date.now;
  const frames = buildFrames(job.conv, job.outcome);
  const user = buildReviewDigest(job.conv.goal, frames, {
    contextTurns: job.settings.contextTurns,
  });
  const system = buildReviewSystem(job.settings.maxChars, job.settings.focus, job.catalogue);
  const result = await callFast({
    resolved: job.fast,
    system,
    user,
    maxTokens: AGENT_LIMITS.reviewOutputTokens,
    timeoutMs: job.timeoutMs,
    signal: job.signal,
  });
  // C-TRACE (spec §5.5 RV-07): the *caller* knows what this prompt is for, so it records the
  // evidence here - `send.ts` only knows the request it was handed. These two bodies are the
  // answer to "what did the inspecting agent say, and what came back".
  recordFastCall(job.trace, {
    label: job.fast.label,
    prompt: JSON.stringify({ system, user, maxTokens: AGENT_LIMITS.reviewOutputTokens }),
    reply: result.ok ? result.text : null,
    inputTokens: result.ok ? result.inputTokens : null,
    outputTokens: result.ok ? result.outputTokens : null,
    latencyMs: result.latencyMs,
    outcome: result.ok ? 'ok' : result.reason === 'timeout' ? 'timeout' : 'failed',
    reason: result.ok ? null : result.reason,
  });
  if (!result.ok) {
    const status = result.reason === 'timeout' ? 'timeout' : 'failed';
    recordReview(job.trace, {
      delivery: null,
      maxChars: job.settings.maxChars,
      turn: job.turn,
      adviceChars: null,
      outcome: status === 'timeout' ? 'timeout' : 'failed',
      reason: result.reason,
    });
    return blank(status, result.reason, result.latencyMs);
  }
  // The need line is read from the raw reply: normalising first would fold its newline away.
  const catalogue = job.catalogue ?? [];
  const split =
    catalogue.length > 0
      ? splitNeedLine(result.text, new Set(catalogue))
      : { text: result.text, needs: [], invalid: 0 };
  const critique = normalizeCritique(split.text, job.settings.maxChars);
  const base = {
    ...blank(critique.kind, null, result.latencyMs),
    ...tokens(result),
    needs: split.needs,
    invalidNeeds: split.invalid,
  };
  parkNeeds(job, split.needs, { store: deps.needs, now });
  if (critique.kind !== 'advice') {
    recordReview(job.trace, {
      delivery: null,
      maxChars: job.settings.maxChars,
      turn: job.turn,
      adviceChars: null,
      outcome: 'ok',
      reason: critique.kind,
    });
    return base;
  }
  const runId = newRunId();
  const prefixCount = job.conv.messages.length;
  const store = deps.store === undefined ? pendingReviews() : deps.store;
  store?.put(
    {
      conversationKey: job.conversationKey,
      prefixCount,
      prefixHash: prefixHash(job.conv.messages, prefixCount),
      text: critique.text,
      turn: job.turn,
      fastLabel: job.fast.label,
      runId,
      createdAt: now(),
    },
    job.settings.ttlSec * 1000,
  );
  recordReview(job.trace, {
    delivery: 'waiting',
    maxChars: job.settings.maxChars,
    turn: job.turn,
    adviceChars: critique.text.length,
    runId,
    outcome: 'ok',
  });
  return { ...base, text: critique.text, runId };
}

/** Park the reviewer's needs for the next request (independent of the advice slot, spec CA RV-2). */
function parkNeeds(
  job: ReviewJob,
  needs: readonly CapabilityId[],
  context: { store: NeedStore | null | undefined; now: () => number },
): void {
  if (needs.length === 0 || context.store === null) return;
  const store = context.store === undefined ? needStore() : context.store;
  store.put(
    { conversationKey: job.conversationKey, conv: job.conv, needs, source: 'reflection', now: context.now() },
    job.settings.ttlSec * 1000,
  );
}

function tokens(result: { inputTokens: number | null; outputTokens: number | null }) {
  return { inputTokens: result.inputTokens, outputTokens: result.outputTokens };
}

function blank(status: ReviewResult['status'], reason: string | null, latencyMs: number): ReviewResult {
  return {
    status,
    reason,
    text: null,
    inputTokens: null,
    outputTokens: null,
    latencyMs,
    runId: null,
    needs: [],
    invalidNeeds: 0,
  };
}
