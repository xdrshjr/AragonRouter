import { getMaxUpstreamAttempts } from '@/lib/env';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError } from '@/lib/egress/types';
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
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { FastFailure } from '@/lib/agent/types';
import { recordRouteOutcome } from '@/lib/model-routes';
import { mergeSignals, sendWithCredentialPool, type AttemptBudget } from '@/lib/provider-credentials';
import { getRelayProvider } from '@/lib/providers';
import {
  RELAY_PATHS,
  bufferSuccessBody,
  buildUpstreamHeaders,
  cancelUpstreamBody,
  joinUpstreamUrl,
  redactSecrets,
} from '@/lib/upstream';

const DETAIL_MAX = 200;
const ERROR_READ_MAX = 4096;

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
  const provider = getRelayProvider(candidate.providerId);
  if (!provider) return failure('no_target', 'fast model provider no longer exists', true);
  const plan = resolveEgressPlan(provider.id);
  if (plan.mode === 'airport' && plan.summary.nodes === 0 && !plan.allowDirectFallback) {
    return failure('egress_unavailable', 'the bound airport pool has no usable node', true);
  }
  const url = joinUpstreamUrl(provider.baseUrl, RELAY_PATHS[protocol]);
  const payload = JSON.stringify(
    buildFastBody(protocol, {
      model: candidate.upstreamModelId,
      system: input.system,
      user: input.user,
      maxTokens: input.maxTokens,
      tokenField: field,
    }),
  );
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const pooled = await sendWithCredentialPool({
      provider,
      budget: context.budget,
      reserve,
      clientSignal: context.signal,
      send: async (apiKey, ctx) => {
        const signal = mergeSignals(context.signal, ctx.extraSignal) ?? null;
        const sent = await sendThroughPlan({
          plan,
          callIndex: ctx.callIndex,
          sendOnce: (egress) =>
            upstreamFetch(
              url,
              {
                method: 'POST',
                headers: buildUpstreamHeaders(protocol, apiKey, new Headers(), false),
                body: payload,
                signal,
                cache: 'no-store',
              },
              { fetchImpl, egress, signal },
            ),
        });
        return sent.response;
      },
    });
    return await interpret(context, pooled);
  } catch (error) {
    if (error instanceof EgressError) {
      return failure('egress_unavailable', redactSecrets(error.message, []), true);
    }
    return failure('no_credential', describe(error), true);
  }
}

type Pooled = Awaited<ReturnType<typeof sendWithCredentialPool>>;

async function interpret(context: CallContext, pooled: Pooled): Promise<Attempt> {
  const secrets = pooled.attemptedKeys;
  if (pooled.aborted || context.signal.aborted) {
    await cancelUpstreamBody(pooled.response?.body ?? null);
    const timedOut = context.timeout.aborted && !context.input.signal?.aborted;
    return failure(timedOut ? 'timeout' : 'aborted', 'fast model call did not finish in time');
  }
  if (pooled.served && pooled.response) return readAnswer(context, pooled.response, secrets);
  const status = pooled.response?.status ?? pooled.failure?.status ?? 502;
  const body = await readErrorText(pooled.response, secrets);
  if (context.input.resolved.protocol === 'openai' && isTokenFieldError(status, body)) {
    return failure('upstream_error', TOKEN_FIELD_MARK, false);
  }
  if (pooled.failure?.kind === 'no_credential') {
    return failure('no_credential', redactSecrets(pooled.failure.message, secrets), true);
  }
  const message = redactSecrets(pooled.failure?.message ?? '', secrets);
  const detail = `upstream responded ${status}${message ? `: ${message}` : ''}${body ? ` ${body}` : ''}`;
  const retryable = pooled.targetRetryable || !pooled.response || status >= 500;
  return failure('upstream_error', redactSecrets(detail, secrets), retryable);
}

async function readErrorText(response: Response | null, secrets: string[]): Promise<string> {
  if (!response?.body) return '';
  try {
    const text = (await response.text()).slice(0, ERROR_READ_MAX);
    return redactSecrets(text, secrets);
  } catch {
    return '';
  }
}

async function readAnswer(
  context: CallContext,
  response: Response,
  secrets: string[],
): Promise<Attempt> {
  if (!response.body) return failure('bad_response', 'empty fast model answer', true);
  const buffered = await bufferSuccessBody(response.body, AGENT_LIMITS.fastResponseBytes);
  if (buffered.kind === 'passthrough') {
    await buffered.stream.cancel().catch(() => undefined);
    return failure('bad_response', 'fast model answer is too large', true);
  }
  const text = new TextDecoder().decode(buffered.bytes);
  const answer = extractFastAnswer(context.input.resolved.protocol, text);
  if (!answer) return failure('bad_response', redactSecrets('unreadable fast model answer', secrets), true);
  return { ok: true, ...answer };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
