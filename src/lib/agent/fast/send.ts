import { sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError } from '@/lib/egress/types';
import { extractFastAnswer } from '@/lib/agent/fast/payload';
import type { FastCandidate } from '@/lib/agent/fast/target';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { FastFailure, Protocol } from '@/lib/agent/types';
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

/** Why a send produced no usable answer; `detail` is already redacted and trimmed. */
export interface RawFailure {
  reason: FastFailure;
  detail: string;
}

/**
 * One candidate's raw outcome. `status` is the upstream HTTP status (or the credential pool's
 * own status when no response arrived); `text` is the response body (a successful answer in full,
 * an error body redacted and trimmed to 4 KiB). `failure` is null exactly when the upstream
 * answered 2xx with a readable body.
 */
export interface RawSend {
  status: number | null;
  text: string;
  failure: RawFailure | null;
  /** Another route target could still answer. */
  retryable: boolean;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
}

export interface SendContext {
  protocol: Protocol;
  budget: AttemptBudget;
  /** Merged abort signal (deadline plus client): the one the upstream request obeys. */
  signal: AbortSignal;
  /** The deadline alone, so an abort can be told apart from a timeout. */
  timeout: AbortSignal | null;
  /** The caller's own signal, when it has one. */
  external: AbortSignal | undefined;
  fetchImpl?: typeof fetch;
}

type Pooled = Awaited<ReturnType<typeof sendWithCredentialPool>>;

function fail(reason: FastFailure, detail: string, retryable: boolean, status: number | null = null): RawSend {
  return {
    status,
    text: '',
    failure: { reason, detail: detail.slice(0, DETAIL_MAX) },
    retryable,
    usage: null,
  };
}

/**
 * Send one already-serialised body to one candidate through the credential pool and the
 * provider's egress plan (the same path real traffic takes) and report what came back. It
 * neither touches the circuit breaker nor decides what the answer means.
 */
export async function sendCandidate(
  context: SendContext,
  candidate: FastCandidate,
  payload: string,
  reserve: number,
): Promise<RawSend> {
  const provider = getRelayProvider(candidate.providerId);
  if (!provider) return fail('no_target', 'fast model provider no longer exists', true);
  const plan = resolveEgressPlan(provider.id);
  if (plan.mode === 'airport' && plan.summary.nodes === 0 && !plan.allowDirectFallback) {
    return fail('egress_unavailable', 'the bound airport pool has no usable node', true);
  }
  const { protocol } = context;
  const url = joinUpstreamUrl(provider.baseUrl, RELAY_PATHS[protocol]);
  const fetchImpl = context.fetchImpl ?? fetch;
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
    return await interpretPooled(context, pooled);
  } catch (error) {
    if (error instanceof EgressError) {
      return fail('egress_unavailable', redactSecrets(error.message, []), true);
    }
    return fail('no_credential', error instanceof Error ? error.message : String(error), true);
  }
}

async function interpretPooled(context: SendContext, pooled: Pooled): Promise<RawSend> {
  const secrets = pooled.attemptedKeys;
  if (pooled.aborted || context.signal.aborted) {
    await cancelUpstreamBody(pooled.response?.body ?? null);
    const timedOut = (context.timeout?.aborted ?? false) && !context.external?.aborted;
    return fail(timedOut ? 'timeout' : 'aborted', 'fast model call did not finish in time', false);
  }
  if (pooled.served && pooled.response) return readServed(context, pooled.response);
  const status = pooled.response?.status ?? pooled.failure?.status ?? null;
  const text = await readErrorText(pooled.response, secrets);
  if (pooled.failure?.kind === 'no_credential') {
    const detail = redactSecrets(pooled.failure.message, secrets);
    return { ...fail('no_credential', detail, true, status), text };
  }
  const message = redactSecrets(pooled.failure?.message ?? '', secrets);
  const shown = `upstream responded ${status ?? 502}${message ? `: ${message}` : ''}${text ? ` ${text}` : ''}`;
  const retryable = pooled.targetRetryable || !pooled.response || (status ?? 502) >= 500;
  return { ...fail('upstream_error', redactSecrets(shown, secrets), retryable, status), text };
}

async function readErrorText(response: Response | null, secrets: string[]): Promise<string> {
  if (!response?.body) return '';
  try {
    return redactSecrets((await response.text()).slice(0, ERROR_READ_MAX), secrets);
  } catch {
    return '';
  }
}

async function readServed(context: SendContext, response: Response): Promise<RawSend> {
  const status = response.status;
  if (!response.body) return fail('bad_response', 'empty fast model answer', true, status);
  const buffered = await bufferSuccessBody(response.body, AGENT_LIMITS.fastResponseBytes);
  if (buffered.kind === 'passthrough') {
    await buffered.stream.cancel().catch(() => undefined);
    return fail('bad_response', 'fast model answer is too large', true, status);
  }
  const text = new TextDecoder().decode(buffered.bytes);
  const answer = extractFastAnswer(context.protocol, text);
  const usage = answer ? { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens } : null;
  return { status, text, failure: null, retryable: false, usage };
}
