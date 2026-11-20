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
}

export interface ReviewDeps {
  callFast?: (input: FastCallInput) => Promise<FastCallResult>;
  now?: () => number;
  /** `undefined`: the process-wide store; `null`: do not park the advice (preflight uses it at once). */
  store?: PendingReviewStore | null;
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
  const result = await callFast({
    resolved: job.fast,
    system: buildReviewSystem(job.settings.maxChars, job.settings.focus),
    user,
    maxTokens: AGENT_LIMITS.reviewOutputTokens,
    timeoutMs: job.timeoutMs,
    signal: job.signal,
  });
  if (!result.ok) {
    const status = result.reason === 'timeout' ? 'timeout' : 'failed';
    return blank(status, result.reason, result.latencyMs);
  }
  const critique = normalizeCritique(result.text, job.settings.maxChars);
  const base = { ...blank(critique.kind, null, result.latencyMs), ...tokens(result) };
  if (critique.kind !== 'advice') return base;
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
  return { ...base, text: critique.text, runId };
}

function tokens(result: { inputTokens: number | null; outputTokens: number | null }) {
  return { inputTokens: result.inputTokens, outputTokens: result.outputTokens };
}

function blank(status: ReviewResult['status'], reason: string | null, latencyMs: number): ReviewResult {
  return { status, reason, text: null, inputTokens: null, outputTokens: null, latencyMs, runId: null };
}
