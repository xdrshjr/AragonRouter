import { clientError } from '@/lib/api-helpers';
import { getMaxBufferedResponseBytes, getMaxUpstreamAttempts } from '@/lib/env';
import { persistLog, type RelayLogDraft } from '@/lib/logs';
import {
  findRouteByPublicModelId,
  recordRouteOutcome,
  selectRouteTargets,
  type ModelRoutePublic,
  type RouteSelection,
  type RouteTargetPublic,
} from '@/lib/model-routes';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { isNodeAttempt, type EgressAttempt } from '@/lib/egress/types';
import { getRelayProvider, type RelayProvider } from '@/lib/providers';
import { sendThroughPlan } from '@/lib/egress/attempts';
import {
  mergeSignals,
  sendWithCredentialPool,
  type AttemptBudget,
  type PoolOutcome,
} from '@/lib/provider-credentials';
import { ERROR_PREVIEW_LIMIT, modelFromBody } from '@/lib/relay-body';
import { recordRoutePlan, recordUpstreamAttempt } from '@/lib/trace/capture';
import type { TraceRecorder } from '@/lib/trace/recorder';
import type { RelayResult } from '@/lib/relay-types';
import type { Protocol } from '@/lib/types';
import {
  applySseData,
  bufferErrorBody,
  buildClientHeaders,
  buildUpstreamHeaders,
  bufferSuccessBody,
  buildSignal,
  cancelUpstreamBody,
  clientStatusText,
  createSseModelRewriter,
  describeFetchError,
  hasNullBodyStatus,
  joinUpstreamUrl,
  parseUsageFromJson,
  redactHeaderValues,
  redactPreview,
  redactSecrets,
  relayResponse,
  rewriteModelInJsonText,
  rewriteRequestBody,
  type UsageSnapshot,
} from '@/lib/upstream';

/* ================================================================== *
 * C-ROUTE-RELAY: the routed forwarding path.
 *
 * `relay()` first asks whether the requested model name is a route. When it is not -
 * the normal case, and the only case before routes existed - none of this runs and the
 * plain path forwards exactly as it always has.
 *
 * When it is, this section owns the call: pick a target (the routing kernel), rewrite
 * the body for that target, send it, classify the answer, record the outcome, and either
 * fail over or return the answer with its model names rewritten to the public one. Every
 * attempt writes one `recordRouteOutcome`; the request writes exactly one `request_logs`
 * row, routing columns included, however many targets it burned.
 * ================================================================== */

/** One inbound request that resolved to a route, plus everything the loop needs. */
export interface RouteRelayContext {
  route: ModelRoutePublic;
  protocol: Protocol;
  path: string;
  request: Request;
  /** The client's parsed body; never mutated, re-shaped per attempt. */
  body: Record<string, unknown>;
  stream: boolean;
  apiKeyId: string | null;
  fetchImpl: typeof fetch;
  startedAt: number;
  /** Agent layer augmentations this request carries (`r1g2m3`); stamped on every log row. */
  agentApplied?: string | null;
  /** C-TRACE: the request's collector; the shared no-op when it is not captured. */
  trace?: TraceRecorder | null;
}

/** Which pool credential answered a target, and how many upstream calls it took. */
interface RouteCredentialTrace {
  credentialId: string | null;
  /** Calls made so far by this request, across every target tried. */
  credentialCalls: number;
  /** C-EGRESS: which airport/node carried the call; all `null` on a direct call. */
  egressAirportId: string | null;
  egressNodeId: string | null;
  egressNodeName: string | null;
  /** Node attempts burned by the calls of this target. */
  /** Node attempts of the call that answered; NULL for a direct one. */
  egressAttempts: number | null;
}

/** A target that answered with a relayable success. */
interface RouteServed extends RouteCredentialTrace {
  kind: 'served';
  upstream: Response;
  provider: RelayProvider;
  /** Every key the pool tried for this target. */
  secrets: string[];
}

/** A target that did not serve the request; `retryable` decides the failover. */
interface RouteFailure extends RouteCredentialTrace {
  kind: 'failed';
  retryable: boolean;
  /** HTTP status, type and message the client receives when this attempt ends the call. */
  status: number;
  type: string;
  message: string;
  /** The last upstream answer, kept so its error body can be forwarded (redacted). */
  upstream: Response | null;
  providerName: string | null;
  /** The attempted pool credentials: everything derived from them is scrubbed with them. */
  secrets: string[];
}

type RouteAttempt = RouteServed | RouteFailure;

/** Build the log row of a routed request; the caller fills in the outcome fields. */
function routeLogDraft(
  context: RouteRelayContext,
  target: RouteTargetPublic | null,
  attempts: number,
): RelayLogDraft {
  return {
    protocol: context.protocol,
    path: context.path,
    // The client only sees the public name; the real model lives in `upstream_model`.
    model: context.route.publicModelId,
    upstream: target ? target.providerName : null,
    status: 0,
    latencyMs: 0,
    inputTokens: null,
    outputTokens: null,
    apiKeyId: context.apiKeyId,
    error: null,
    stream: context.stream,
    routeId: context.route.id,
    routeModel: context.route.publicModelId,
    upstreamModel: target ? target.upstreamModelId : null,
    attempts,
    agentApplied: context.agentApplied ?? null,
    traceId: context.trace?.traceId || null,
  };
}

/** Stamp the pool credential and egress columns of a routed request onto its log row. */
function applyCredentialTrace(draft: RelayLogDraft, trace: RouteCredentialTrace): void {
  draft.credentialId = trace.credentialId;
  draft.credentialAttempts = trace.credentialCalls;
  draft.egressAirportId = trace.egressAirportId;
  draft.egressNodeId = trace.egressNodeId;
  draft.egressNodeName = trace.egressNodeName;
  draft.egressAttempts = trace.egressAttempts;
}

/** Record one attempt's outcome; a storage problem is logged, never thrown. */
function recordRouteAttempt(
  routeId: string,
  targetId: string,
  outcome: 'success' | 'failure',
): void {
  try {
    recordRouteOutcome({ routeId, targetId, outcome });
  } catch (error) {
    console.error('[relay] unable to record the route outcome:', error);
  }
}

/** The targets this request may try, in order, capped by `maxAttempts`. */
function routeAttemptTargets(selection: RouteSelection): RouteTargetPublic[] {
  return selection.candidates.slice(0, Math.max(1, selection.maxAttempts));
}

/** Log and answer a routed request that could not even be attempted. */
function routeUnavailable(
  context: RouteRelayContext,
  status: number,
  message: string,
): RelayResult {
  const draft = routeLogDraft(context, null, 0);
  draft.status = status;
  draft.error = message;
  draft.latencyMs = Date.now() - context.startedAt;
  persistLog(draft);
  return { response: clientError(message, status, 'api_error'), log: draft, provider: null };
}

/** The target's airport pool has nothing dialable and fallback is off: 503, no upstream call. */
function egressUnavailableTarget(target: RouteTargetPublic): RouteFailure {
  return {
    kind: 'failed',
    retryable: true,
    status: 503,
    type: 'api_error',
    message: `no healthy egress node for provider "${target.providerId}"`,
    upstream: null,
    providerName: target.providerName,
    secrets: [],
    credentialId: null,
    credentialCalls: 0,
    egressAirportId: null,
    egressNodeId: null,
    egressNodeName: null,
    egressAttempts: null,
  };
}

/** Failure shared by every "this target could not even be tried" case. */
function unusableTarget(target: RouteTargetPublic, message: string): RouteFailure {
  return {
    kind: 'failed',
    retryable: true,
    status: 503,
    type: 'api_error',
    message,
    upstream: null,
    providerName: target.providerName,
    secrets: [],
    credentialId: null,
    credentialCalls: 0,
    egressAirportId: null,
    egressNodeId: null,
    egressNodeName: null,
    egressAttempts: null,
  };
}

/** Everything one target attempt needs besides the request context. */
interface TargetAttemptInput {
  target: RouteTargetPublic;
  budget: AttemptBudget;
  /** Targets still to come; the pool keeps one upstream call for each of them. */
  reserve: number;
}

/**
 * One attempt against one pool member (a provider and its credential pool).
 *
 * Inside the provider the rotation engine already moved through credentials. What is
 * left to decide here is whether another *target* could do better: network errors, 5xx,
 * 429, 408 and credential problems (401/402/403, no usable key) are retryable because a
 * different provider may answer; any other 4xx is final - the request is wrong, so
 * retrying elsewhere multiplies the same error.
 */
async function attemptRouteTarget(
  context: RouteRelayContext,
  input: TargetAttemptInput,
): Promise<RouteAttempt> {
  const { target } = input;
  const provider = getRelayProvider(target.providerId);
  if (!provider) {
    return unusableTarget(target, `target provider "${target.providerName}" no longer exists`);
  }

  const payload = JSON.stringify(
    rewriteRequestBody({
      protocol: context.protocol,
      body: context.body,
      upstreamModelId: target.upstreamModelId,
      systemPrompt: context.route.systemPrompt,
    }),
  );
  const url = joinUpstreamUrl(provider.baseUrl, context.path);
  // Each target is a different provider, hence its own plan (and its own airports).
  const plan = resolveEgressPlan(provider.id);
  if (plan.mode === 'airport' && plan.summary.nodes === 0 && !plan.allowDirectFallback) {
    return egressUnavailableTarget(target);
  }
  let pooled: PoolOutcome;
  let lastAttempt: EgressAttempt | null = null;
  let nodeAttempts = 0;
  try {
    pooled = await sendWithCredentialPool({
      provider,
      budget: input.budget,
      reserve: input.reserve,
      clientSignal: context.request.signal,
      send: async (apiKey, ctx) => {
        const signal = mergeSignals(buildSignal(context.request), ctx.extraSignal) ?? null;
        const sent = await sendThroughPlan({
          plan,
          callIndex: ctx.callIndex,
          sendOnce: (attempt) =>
            upstreamFetch(
              url,
              {
                method: 'POST',
                headers: buildUpstreamHeaders(
                  context.protocol,
                  apiKey,
                  context.request.headers,
                  context.stream,
                ),
                body: payload,
                signal,
                cache: 'no-store',
              },
              { fetchImpl: context.fetchImpl, egress: attempt, signal },
            ),
        });
        lastAttempt = sent.attempt;
        nodeAttempts += sent.nodeAttempts;
        return sent.response;
      },
    });
  } catch (error) {
    // A missing ENCRYPTION_KEY makes this member unusable, not the route.
    const reason = error instanceof Error ? error.message : 'the provider cannot be used';
    return unusableTarget(target, reason);
  }
  return attemptFromOutcome(provider, pooled, { lastAttempt, nodeAttempts });
}

/** Translate the pool's answer into the route loop's vocabulary. */
function attemptFromOutcome(
  provider: RelayProvider,
  pooled: PoolOutcome,
  egress: { lastAttempt: EgressAttempt | null; nodeAttempts: number },
): RouteAttempt {
  const secrets = pooled.attemptedKeys;
  const node = egress.lastAttempt && isNodeAttempt(egress.lastAttempt)
    ? egress.lastAttempt.node
    : null;
  const trace = {
    credentialId: pooled.credential?.id ?? null,
    credentialCalls: pooled.upstreamCalls,
    egressAirportId: node ? node.airportId : null,
    egressNodeId: node ? node.id : null,
    egressNodeName: node ? node.name : null,
    // A direct call has no attempt count to report: NULL keeps the column meaning
    // "no egress concept", exactly like `route_id` on a non-routed row.
    egressAttempts: node === null ? null : egress.nodeAttempts,
  };
  if (pooled.served && pooled.response) {
    return { kind: 'served', upstream: pooled.response, provider, secrets, ...trace };
  }
  if (pooled.aborted) {
    // The client left: nothing downstream is listening, so no other target is tried.
    return {
      kind: 'failed', retryable: false, status: 504, type: 'timeout_error',
      message: 'upstream request timed out', upstream: null,
      providerName: provider.name, secrets, ...trace,
    };
  }
  const failure = pooled.failure;
  return {
    kind: 'failed',
    retryable: pooled.targetRetryable,
    status: failure?.status ?? 502,
    type: failure?.type ?? 'api_error',
    message: redactSecrets(failure?.message ?? 'upstream relay failed', secrets),
    upstream: pooled.response,
    providerName: provider.name,
    secrets,
    ...trace,
  };
}

/**
 * C-ROUTE-RELAY: forward one request through a route.
 *
 * Tries the ordered candidates until one serves the request, a non-retryable answer
 * arrives, or `maxAttempts` is spent; the final failure forwards the last
 * upstream error body after redaction.
 */
export async function relayThroughRoute(context: RouteRelayContext): Promise<RelayResult> {
  let selection: RouteSelection;
  try {
    selection = selectRouteTargets(context.route, context.protocol);
  } catch (error) {
    console.error('[relay] route selection failed:', error);
    const message = error instanceof Error ? error.message : 'unable to select a route target';
    return routeUnavailable(context, 500, message);
  }

  const targets = routeAttemptTargets(selection);
  // C-TRACE: what the routing kernel decided, before a single byte leaves the gateway.
  recordRoutePlan(context.trace, {
    strategy: context.route.strategy,
    targetsConsidered: selection.candidates.length,
    maxAttempts: selection.maxAttempts,
    targets: targets.length,
  });
  if (targets.length === 0) {
    // Every member disabled, gone or speaking the other protocol: the honest answer is
    // "this route cannot serve you", not an upstream error.
    const message =
      `route "${context.route.publicModelId}" has no usable ${context.protocol} target`;
    return routeUnavailable(context, 503, message);
  }

  let attempts = 0;
  let credentialCalls = 0;
  let failure: RouteFailure | null = null;
  let failedTarget: RouteTargetPublic | null = null;
  // One budget for the whole request: targets and pool credentials draw from it together.
  const budget: AttemptBudget = { remaining: getMaxUpstreamAttempts() };
  for (const [index, target] of targets.entries()) {
    if (budget.remaining <= 0) break;
    attempts += 1;
    const reserve = targets.length - index - 1;
    const outcome = await attemptRouteTarget(context, { target, budget, reserve });
    credentialCalls += outcome.credentialCalls;
    outcome.credentialCalls = credentialCalls;
    // Every attempt is recorded, whatever its verdict. Cooldown only reorders the pool,
    // it never removes a member, so a streak of client errors cannot take a route down.
    const label = outcome.kind === 'served' ? 'success' : 'failure';
    recordRouteAttempt(context.route.id, target.id, label);
    // C-TRACE: one span per target attempt. `attempt` aligns it with `request_logs.attempts`,
    // which is how one log row and N spans stay related without a second row (spec §5.7).
    recordUpstreamAttempt(context.trace, {
      attempt: attempts,
      provider: { id: target.providerId, name: target.providerName },
      status: outcome.kind === 'served' ? outcome.upstream.status : outcome.status,
      retryable: outcome.kind === 'failed' ? outcome.retryable : false,
      failure: outcome.kind === 'failed' ? outcome.message : null,
      credentialId: outcome.credentialId,
      egressNodeId: outcome.egressNodeId,
      egressNode: outcome.egressNodeName,
      upstreamModel: target.upstreamModelId,
      payload: JSON.stringify(
        rewriteRequestBody({
          protocol: context.protocol,
          body: context.body,
          upstreamModelId: target.upstreamModelId,
          systemPrompt: context.route.systemPrompt,
        }),
      ),
    });
    if (outcome.kind === 'served') return routeServedResult(context, outcome, target, attempts);
    failure = outcome;
    failedTarget = target;
    if (!outcome.retryable || attempts >= targets.length) break;
    // Not the last word: release the body of the answer being abandoned.
    await cancelUpstreamBody(outcome.upstream?.body ?? null);
  }

  // The loop either returned a served result or left the last failure behind.
  if (!failure || !failedTarget) return routeUnavailable(context, 502, 'upstream relay failed');
  return routeFailedResult(context, failure, failedTarget, attempts);
}

/** C-ROUTE-RELAY: answer with the (redacted) error of the last attempt. */
async function routeFailedResult(
  context: RouteRelayContext,
  failure: RouteFailure,
  target: RouteTargetPublic,
  attempts: number,
): Promise<RelayResult> {
  const draft = routeLogDraft(context, target, attempts);
  applyCredentialTrace(draft, failure);
  draft.status = failure.status;
  draft.error = failure.message;
  const providerInfo = { id: target.providerId, name: target.providerName };
  const synthetic = (): RelayResult => {
    draft.latencyMs = Date.now() - context.startedAt;
    persistLog(draft);
    return {
      response: clientError(failure.message, failure.status, failure.type),
      log: draft,
      provider: providerInfo,
    };
  };

  const upstream = failure.upstream;
  if (!upstream || !upstream.body) return synthetic();
  const buffered = await bufferErrorBody(upstream.body, (value) =>
    redactSecrets(value, failure.secrets),
  );
  const text = buffered.text;
  // A cut body could split the credential so it no longer matches the redaction, and an
  // empty body gives a client SDK nothing to report: both get the structured shape.
  if (!buffered.complete || text.trim().length === 0) return synthetic();

  draft.error = redactPreview(text, failure.secrets, ERROR_PREVIEW_LIMIT, failure.message);
  draft.latencyMs = Date.now() - context.startedAt;
  persistLog(draft);
  const headers = buildClientHeaders(upstream.headers, context.stream);
  redactHeaderValues(headers, failure.secrets);
  return {
    response: relayResponse(
      failure.status,
      clientStatusText(upstream.statusText, failure.secrets),
      headers,
      new TextEncoder().encode(redactSecrets(text, failure.secrets)),
    ),
    log: draft,
    provider: providerInfo,
  };
}

/** C-ROUTE-RELAY: hand back one served answer, model names rewritten to the public one. */
async function routeServedResult(
  context: RouteRelayContext,
  served: RouteServed,
  target: RouteTargetPublic,
  attempts: number,
): Promise<RelayResult> {
  const { upstream, provider, secrets } = served;
  const draft = routeLogDraft(context, target, attempts);
  applyCredentialTrace(draft, served);
  draft.status = upstream.status;
  const headers = buildClientHeaders(upstream.headers, context.stream);
  redactHeaderValues(headers, secrets);
  if (context.stream && upstream.ok && !hasNullBodyStatus(upstream.status)) {
    headers.set('content-type', 'text/event-stream; charset=utf-8');
  }
  const statusText = clientStatusText(upstream.statusText, secrets);
  const providerInfo = { id: provider.id, name: provider.name };

  if (hasNullBodyStatus(upstream.status)) {
    await cancelUpstreamBody(upstream.body);
    draft.latencyMs = Date.now() - context.startedAt;
    persistLog(draft);
    const response = relayResponse(upstream.status, statusText, headers, null);
    return { response, log: draft, provider: providerInfo };
  }
  if (context.stream) return routeStreamResult(context, served, draft, headers, statusText);
  return routeBufferedResult(context, served, draft, headers, statusText);
}

/** C-ROUTE-RELAY: non-streaming answer - rewrite `model`, keep every other byte. */
async function routeBufferedResult(
  context: RouteRelayContext,
  served: RouteServed,
  draft: RelayLogDraft,
  headers: Headers,
  statusText: string,
): Promise<RelayResult> {
  const { upstream, provider } = served;
  const providerInfo = { id: provider.id, name: provider.name };
  let bytes: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  if (upstream.body) {
    try {
      const buffered = await bufferSuccessBody(upstream.body, getMaxBufferedResponseBytes());
      if (buffered.kind === 'passthrough') {
        // Over the buffering budget: the model name cannot be rewritten without holding
        // the whole body, and losing no byte beats renaming one field.
        draft.latencyMs = Date.now() - context.startedAt;
        persistLog(draft);
        return {
          response: relayResponse(upstream.status, statusText, headers, buffered.stream),
          log: draft,
          provider: providerInfo,
        };
      }
      // `bufferSuccessBody` allocates a plain ArrayBuffer-backed array.
      bytes = buffered.bytes as Uint8Array<ArrayBuffer>;
    } catch (error) {
      const described = describeFetchError(error);
      const message = redactSecrets(described.message, served.secrets);
      draft.status = described.status;
      draft.error = message;
      draft.latencyMs = Date.now() - context.startedAt;
      persistLog(draft);
      return {
        response: clientError(message, described.status, described.type),
        log: draft,
        provider: providerInfo,
      };
    }
  }

  const text = new TextDecoder().decode(bytes);
  const rewritten = rewriteModelInJsonText(text, context.route.publicModelId);
  const payload = rewritten ?? text;
  const usage = parseUsageFromJson(context.protocol, payload);
  draft.inputTokens = usage.inputTokens > 0 ? usage.inputTokens : null;
  draft.outputTokens = usage.outputTokens > 0 ? usage.outputTokens : null;
  draft.latencyMs = Date.now() - context.startedAt;
  persistLog(draft);
  return {
    response: relayResponse(
      upstream.status,
      statusText,
      headers,
      rewritten === null ? bytes : new TextEncoder().encode(payload),
    ),
    log: draft,
    provider: providerInfo,
  };
}

/** C-ROUTE-RELAY: streaming answer - every `data:` line rewritten, log on flush. */
function routeStreamResult(
  context: RouteRelayContext,
  served: RouteServed,
  draft: RelayLogDraft,
  headers: Headers,
  statusText: string,
): RelayResult {
  const { upstream, provider } = served;
  const usage: UsageSnapshot = {
    inputTokens: 0,
    outputTokens: 0,
    model: context.route.publicModelId,
  };
  const rewriter = createSseModelRewriter(context.route.publicModelId, (payload) => {
    applySseData(context.protocol, payload, usage);
  });
  let finalized = false;
  const finalize = (disconnectMessage?: string): void => {
    if (finalized) return;
    finalized = true;
    draft.latencyMs = Date.now() - context.startedAt;
    draft.inputTokens = usage.inputTokens > 0 ? usage.inputTokens : null;
    draft.outputTokens = usage.outputTokens > 0 ? usage.outputTokens : null;
    if (disconnectMessage) draft.error = disconnectMessage;
    persistLog(draft);
  };
  const providerInfo = { id: provider.id, name: provider.name };
  const body = upstream.body;
  if (!body) {
    finalize();
    const empty = relayResponse(upstream.status, statusText, headers, null);
    return { response: empty, log: draft, provider: providerInfo };
  }

  const reader = body.getReader();
  const source = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          for (const piece of rewriter.flush()) controller.enqueue(piece);
          finalize();
          controller.close();
          return;
        }
        if (!value) return;
        for (const piece of rewriter.push(value)) controller.enqueue(piece);
      } catch (error) {
        finalize('upstream stream failed');
        controller.error(error);
      }
    },
    cancel(reason) {
      finalize('client disconnected before the stream completed');
      reader.cancel(reason).catch(() => undefined);
    },
  });

  const streamed = relayResponse(upstream.status, statusText, headers, source);
  return { response: streamed, log: draft, provider: providerInfo };
}

/**
 * C-ROUTE-RELAY: the route a request resolves to, or `null` for the plain path.
 *
 * Exact match on the client-visible name via the routing kernel; a disabled route is
 * invisible here, which is what makes switching a route off behave exactly like
 * "the route never existed".
 */
export function findRouteForBody(body: Record<string, unknown>): ModelRoutePublic | null {
  const model = modelFromBody(body);
  if (!model) return null;
  try {
    return findRouteByPublicModelId(model);
  } catch (error) {
    // A routing-table read failure must not fail the request: fall back to the plain
    // path, which is what a deployment without routes does anyway.
    console.error('[relay] unable to resolve the model route:', error);
    return null;
  }
}
