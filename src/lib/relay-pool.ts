import { clientError } from '@/lib/api-helpers';
import { getMaxUpstreamAttempts } from '@/lib/env';
import { applyEgressTrace, sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError, type EgressAttempt, type EgressPlan } from '@/lib/egress/types';
import { draftFor, persistLog, type RelayLogBase } from '@/lib/logs';
import { pickPoolProvider, type RelayProvider } from '@/lib/providers';
import { mergeSignals, sendWithCredentialPool, type PoolOutcome } from '@/lib/provider-credentials';
import type { RelayOptions, RelayResult } from '@/lib/relay-types';
import { recordUpstreamAttempt } from '@/lib/trace/capture';
import type { TraceRecorder } from '@/lib/trace/recorder';
import {
  buildSignal,
  buildUpstreamHeaders,
  joinUpstreamUrl,
  redactSecrets,
} from '@/lib/upstream';

/**
 * The plain (non-routed) forwarding path.
 *
 * What C-EGRESS added here is exactly one thing: the upstream call now goes through
 * {@link upstreamFetch} with the egress attempt the plan picked for this call index, and a
 * node that cannot be dialed is retried on the next node with the *same* key. Everything else
 * - credential rotation, error classification, logging - is untouched.
 */

/** Everything the plain path needs to call the provider's pool. */
export interface PlainCallContext {
  options: RelayOptions;
  path: string;
  stream: boolean;
  startedAt: number;
  /** Mutated: gains the credential and egress columns once the pool has answered. */
  logBase: RelayLogBase;
  /** C-TRACE: the request's collector; the shared no-op when it is not captured. */
  trace?: TraceRecorder | null;
}

/** The pool answered (successfully or not): the caller keeps relaying `upstream`. */
export interface PlainUpstream {
  kind: 'upstream';
  upstream: Response;
  provider: RelayProvider;
  /** Every key tried; scrub all of them from anything derived from the answer. */
  secrets: string[];
}

/** The call is over without an upstream answer: this is the finished result. */
export interface PlainFinished {
  kind: 'finished';
  result: RelayResult;
}

export type PlainCall = PlainUpstream | PlainFinished;

function finish(
  context: PlainCallContext,
  provider: RelayProvider | null,
  status: number,
  failure: { message: string; type: string },
  upstreamName?: string,
): PlainFinished {
  const draft = draftFor(context.logBase, {
    upstream: upstreamName ?? provider?.name ?? null,
    status,
    latencyMs: Date.now() - context.startedAt,
    error: failure.message,
  });
  persistLog(draft);
  return {
    kind: 'finished',
    result: {
      response: clientError(failure.message, status, failure.type),
      log: draft,
      provider: provider ? { id: provider.id, name: provider.name } : null,
    },
  };
}

function recordCredential(context: PlainCallContext, outcome: PoolOutcome): void {
  context.logBase.credentialId = outcome.credential?.id ?? null;
  context.logBase.credentialAttempts = outcome.upstreamCalls;
}

function finishWithoutAnswer(
  context: PlainCallContext,
  provider: RelayProvider,
  outcome: PoolOutcome,
): PlainFinished {
  const keys = outcome.attemptedKeys;
  if (outcome.aborted) {
    const aborted = { message: 'upstream request timed out', type: 'timeout_error' };
    return finish(context, provider, 504, aborted);
  }
  const failure = outcome.failure ?? {
    status: 502,
    type: 'api_error',
    message: 'upstream relay failed',
  };
  const message = redactSecrets(failure.message, keys);
  return finish(context, provider, failure.status, { message, type: failure.type });
}

/** The egress plan of one provider, or a 503 when the pool is empty and fallback is off. */
function planFor(provider: RelayProvider): EgressPlan {
  return resolveEgressPlan(provider.id);
}

/** Refuse before a single upstream call when the pool is empty and fallback is off. */
function egressUnavailable(plan: EgressPlan): string | null {
  if (plan.mode !== 'airport') return null;
  if (plan.summary.nodes > 0 || plan.allowDirectFallback) return null;
  return 'the bound airport pool has no usable node';
}

/**
 * The plain path's upstream call: pick the provider, then send through its credential pool
 * from the position the egress plan chose.
 */
export async function callPlainProvider(context: PlainCallContext): Promise<PlainCall> {
  const { options, path, stream } = context;
  const { protocol, request, body } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  let provider: RelayProvider | null;
  try {
    provider = pickPoolProvider(protocol);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'provider configuration error';
    return finish(context, null, 500, { message, type: 'api_error' });
  }
  if (!provider) {
    const message = `no enabled ${protocol} provider is configured`;
    return finish(context, null, 503, { message, type: 'api_error' });
  }

  const url = joinUpstreamUrl(provider.baseUrl, path);
  const payload = JSON.stringify(body);
  let outcome: PoolOutcome;
  let lastAttempt: EgressAttempt | null = null;
  let nodeAttempts = 0;
  try {
    const plan = planFor(provider);
    const unavailable = egressUnavailable(plan);
    if (unavailable) {
      // The honest answer: no node, no fallback, so no upstream call at all.
      return finish(context, provider, 503, { message: unavailable, type: 'api_error' });
    }
    outcome = await sendWithCredentialPool({
      provider,
      budget: { remaining: getMaxUpstreamAttempts(), calls: 0 },
      clientSignal: request.signal,
      send: async (apiKey, ctx) => {
        // One composite signal for both the fetch init and the dialer: building it twice
        // allocates two `AbortSignal.any` chains for the same request.
        const signal = mergeSignals(buildSignal(request), ctx.extraSignal) ?? null;
        const sent = await sendThroughPlan({
          plan,
          callIndex: ctx.callIndex,
          sendOnce: (attempt) =>
            upstreamFetch(
              url,
              {
                method: 'POST',
                headers: buildUpstreamHeaders(protocol, apiKey, request.headers, stream),
                body: payload,
                signal,
                cache: 'no-store',
              },
              { fetchImpl, egress: attempt, signal },
            ),
        });
        lastAttempt = sent.attempt;
        nodeAttempts += sent.nodeAttempts;
        return sent.response;
      },
    });
  } catch (error) {
    if (error instanceof EgressError) {
      return finish(context, provider, 503, {
        message: redactSecrets(error.message, []),
        type: 'api_error',
      });
    }
    const message = error instanceof Error ? error.message : 'provider configuration error';
    return finish(context, provider, 500, { message, type: 'api_error' });
  }

  if (lastAttempt) applyEgressTrace(context.logBase, lastAttempt, nodeAttempts);
  recordCredential(context, outcome);
  // C-TRACE: one span per plain-path upstream call, with the node it actually left through.
  recordUpstreamAttempt(context.trace, {
    provider,
    status: outcome.response?.status ?? outcome.failure?.status ?? null,
    retryable: outcome.response === null,
    failure: outcome.failure?.message ?? null,
    credentialId: outcome.credential?.id ?? null,
    egressNodeId: context.logBase.egressNodeId ?? null,
    egressNode: context.logBase.egressNodeName ?? null,
    payload,
    secrets: outcome.attemptedKeys,
  });
  if (!outcome.response) return finishWithoutAnswer(context, provider, outcome);
  return { kind: 'upstream', upstream: outcome.response, provider, secrets: outcome.attemptedKeys };
}
