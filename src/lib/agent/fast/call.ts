import { getMaxUpstreamAttempts } from '@/lib/env';
import { loadAgentConfig } from '@/lib/agent/config';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import {
  buildFastBody,
  extractFastAnswer,
  isTokenFieldError,
  learnTokenField,
  otherTokenField,
  tokenFieldFor,
  type TokenField,
} from '@/lib/agent/fast/payload';
import { listFastCandidates, type FastCandidate } from '@/lib/agent/fast/target';
import type { FastCallInput, FastCallResult } from '@/lib/agent/fast/types';
import { sendCandidate, type RawSend } from '@/lib/agent/fast/send';
import type { FastFailure, Protocol } from '@/lib/agent/types';
import { recordRouteOutcome } from '@/lib/model-routes';
import { mergeSignals, type AttemptBudget } from '@/lib/provider-credentials';

const DETAIL_MAX = 200;

interface Failure {
  reason: FastFailure;
  detail: string;
  /** Another route target could still answer. */
  retryable: boolean;
}

type Attempt = { ok: true; text: string; inputTokens: number | null; outputTokens: number | null }
  | ({ ok: false } & Failure);

interface CallContext {
  input: FastCallInput;
  budget: AttemptBudget;
  signal: AbortSignal;
  timeout: AbortSignal;
}

function failure(reason: FastFailure, detail: string, retryable = false): Attempt {
  return { ok: false, reason, detail: detail.slice(0, DETAIL_MAX), retryable };
}

/**
 * Call the fast model through the circuit breaker (spec 5.7.2 / 5.7.3). An open breaker
 * answers `breaker_open` without any upstream traffic; every other outcome feeds it.
 * Never writes `request_logs` and never re-enters `relay()`.
 */
export async function callFastModel(input: FastCallInput): Promise<FastCallResult> {
  const settings = loadAgentConfig().breaker;
  const breaker = fastBreaker();
  if (!breaker.tryAcquire(settings)) {
    return { ok: false, reason: 'breaker_open', detail: 'fast model breaker is open', latencyMs: 0 };
  }
  const result = await callFastModelUnguarded(input);
  if (result.ok) breaker.recordSuccess();
  else breaker.recordFailure(result.reason, settings);
  return result;
}

/** The same call without the breaker (admin "test" button): it neither checks nor feeds it. */
export async function callFastModelUnguarded(input: FastCallInput): Promise<FastCallResult> {
  const startedAt = Date.now();
  const outcome = await attemptAll(input);
  const latencyMs = Date.now() - startedAt;
  if (outcome.ok) return { ...outcome, latencyMs };
  return { ok: false, reason: outcome.reason, detail: outcome.detail, latencyMs };
}

async function attemptAll(input: FastCallInput): Promise<Attempt> {
  const candidates = listFastCandidates(input.resolved);
  if (candidates.length === 0) return failure('no_target', 'no usable fast model target');
  const timeout = AbortSignal.timeout(input.timeoutMs);
  const signal = mergeSignals(timeout, input.signal) ?? timeout;
  const budget: AttemptBudget = { remaining: getMaxUpstreamAttempts(), calls: 0 };
  const context: CallContext = { input, budget, signal, timeout };
  let last: Attempt = failure('no_target', 'no usable fast model target');
  for (const [index, candidate] of candidates.entries()) {
    if (budget.remaining <= 0) break;
    last = await attemptCandidate(context, candidate, candidates.length - index - 1);
    recordCandidate(candidate, last);
    if (last.ok || !last.retryable) break;
  }
  return last;
}

/** A route candidate's verdict feeds the route's cooldown state, like a client request. */
function recordCandidate(candidate: FastCandidate, attempt: Attempt): void {
  if (!candidate.route || (!attempt.ok && attempt.reason === 'aborted')) return;
  try {
    recordRouteOutcome({
      routeId: candidate.route.routeId,
      targetId: candidate.route.targetId,
      outcome: attempt.ok ? 'success' : 'failure',
    });
  } catch (error) {
    console.error('[agent] unable to record the route outcome:', describe(error));
  }
}

async function attemptCandidate(
  context: CallContext,
  candidate: FastCandidate,
  reserve: number,
): Promise<Attempt> {
  const first = tokenFieldFor(candidate.providerId, candidate.upstreamModelId);
  const attempt = await sendOnce(context, candidate, first, reserve);
  if (attempt.ok || attempt.reason !== 'upstream_error' || attempt.detail !== TOKEN_FIELD_MARK) {
    return attempt;
  }
  if (context.input.resolved.protocol !== 'openai') return failure('upstream_error', 'rejected');
  const flipped = otherTokenField(first);
  const retry = await sendOnce(context, candidate, flipped, reserve);
  if (retry.ok) learnTokenField(candidate.providerId, candidate.upstreamModelId, flipped);
  return retry;
}

/** Internal marker: "the upstream 400 asked for the other token field". */
const TOKEN_FIELD_MARK = '\u0000token-field';

async function sendOnce(
  context: CallContext,
  candidate: FastCandidate,
  field: TokenField,
  reserve: number,
): Promise<Attempt> {
  const { input } = context;
  const protocol = input.resolved.protocol;
  const payload = JSON.stringify(
    buildFastBody(protocol, {
      model: candidate.upstreamModelId,
      system: input.system,
      user: input.user,
      maxTokens: input.maxTokens,
      tokenField: field,
    }),
  );
  const raw = await sendCandidate(
    {
      protocol,
      budget: context.budget,
      signal: context.signal,
      timeout: context.timeout,
      external: input.signal,
      fetchImpl: input.fetchImpl,
    },
    candidate,
    payload,
    reserve,
  );
  return interpret(protocol, raw);
}

function interpret(protocol: Protocol, raw: RawSend): Attempt {
  const { failure: problem } = raw;
  if (!problem) {
    const answer = extractFastAnswer(protocol, raw.text);
    if (!answer) return failure('bad_response', 'unreadable fast model answer', true);
    return { ok: true, ...answer };
  }
  const channelFailure = problem.reason === 'upstream_error' || problem.reason === 'no_credential';
  if (channelFailure && protocol === 'openai' && isTokenFieldError(raw.status ?? 502, raw.text)) {
    return failure('upstream_error', TOKEN_FIELD_MARK, false);
  }
  return failure(problem.reason, problem.detail, raw.retryable);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
