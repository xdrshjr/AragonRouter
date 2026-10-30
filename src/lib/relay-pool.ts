import { clientError } from '@/lib/api-helpers';
import { getMaxUpstreamAttempts } from '@/lib/env';
import { draftFor, persistLog, type RelayLogBase } from '@/lib/logs';
import { pickPoolProvider, type RelayProvider } from '@/lib/providers';
import { mergeSignals, sendWithCredentialPool, type PoolOutcome } from '@/lib/provider-credentials';
import type { RelayOptions, RelayResult } from '@/lib/relay-types';
import {
  buildSignal,
  buildUpstreamHeaders,
  joinUpstreamUrl,
  redactSecrets,
} from '@/lib/upstream';

/** Everything the plain (non-routed) path needs to call the provider's pool. */
export interface PlainCallContext {
  options: RelayOptions;
  path: string;
  stream: boolean;
  startedAt: number;
  /** Mutated: gains the credential columns once the pool has answered. */
  logBase: RelayLogBase;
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

/**
 * The plain path's upstream call: pick the provider, then send through its credential
 * pool. Selection, rotation and the secrets they touch stay in here; the caller only
 * sees an upstream answer to relay or a result that is already final.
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
  try {
    outcome = await sendWithCredentialPool({
      provider,
      budget: { remaining: getMaxUpstreamAttempts() },
      clientSignal: request.signal,
      send: (apiKey, extra) =>
        fetchImpl(url, {
          method: 'POST',
          headers: buildUpstreamHeaders(protocol, apiKey, request.headers, stream),
          body: payload,
          signal: mergeSignals(buildSignal(request), extra) ?? null,
          cache: 'no-store',
        }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'provider configuration error';
    return finish(context, provider, 500, { message, type: 'api_error' });
  }

  recordCredential(context, outcome);
  if (!outcome.response) return finishWithoutAnswer(context, provider, outcome);
  return { kind: 'upstream', upstream: outcome.response, provider, secrets: outcome.attemptedKeys };
}
