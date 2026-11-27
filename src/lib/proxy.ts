import { clientError } from '@/lib/api-helpers';
import { beginAgentTurn } from '@/lib/agent/pipeline';
import { getMaxBufferedResponseBytes } from '@/lib/env';
import { draftFor, persistLog, type RelayLogBase, type RelayLogDraft } from '@/lib/logs';
import { callPlainProvider, type PlainCallContext } from '@/lib/relay-pool';
import { recordIngress, recordResponseOutcome } from '@/lib/trace/capture';
import { isNoopTrace, openTrace } from '@/lib/trace/recorder';
import { tapResponse } from '@/lib/agent/tap';
import { ERROR_PREVIEW_LIMIT, modelFromBody } from '@/lib/relay-body';
import type { RelayOptions, RelayResult } from '@/lib/relay-types';
import { findRouteForBody, relayThroughRoute } from '@/lib/route-relay';
import {
  RELAY_PATHS,
  RESPONSE_STATUS_MAX,
  RESPONSE_STATUS_MIN,
  applySseData,
  bufferErrorBody,
  buildClientHeaders,
  bufferSuccessBody,
  cancelUpstreamBody,
  clientStatusText,
  describeFetchError,
  hasNullBodyStatus,
  isRelayableStatus,
  parseUsageFromJson,
  redactHeaderValues,
  redactPreview,
  redactSecrets,
  relayResponse,
  wantsStream,
  type SuccessBody,
  type UsageSnapshot,
} from '@/lib/upstream';

/** Helpers defined in `upstream.ts`, re-exported here: this module is their import surface. */
export {
  RESPONSE_STATUS_MAX,
  RESPONSE_STATUS_MIN,
  applySseData,
  hasNullBodyStatus,
  isRelayableStatus,
  parseUsageFromJson,
};
export type { UsageSnapshot };
export type { RelayLogDraft };
export type { RelayOptions, RelayResult };

const MAX_SSE_BUFFER = 1_000_000;

/**
 * Proxy one client call to the configured upstream (C9).
 *
 * - a `body.model` that names an enabled route is forwarded through the routing layer
 *   (failover, body rewriting, response model rewriting, routing log columns);
 * - otherwise the first enabled provider for the protocol is used, exactly as before;
 * - strips client credentials and injects the provider credential;
 * - `stream: true` pipes upstream bytes through untouched via `TransformStream`
 *   (no whole-body buffering) and writes the log row on flush;
 * - non-stream responses are forwarded byte-for-byte after usage extraction.
 */
export async function relay(options: RelayOptions): Promise<RelayResult> {
  const { protocol, request, body } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const path = RELAY_PATHS[protocol];
  const stream = wantsStream(body, request);
  const apiKeyId = options.apiKeyId ?? null;
  const startedAt = Date.now();
  const model = modelFromBody(body);
  // C-TRACE: opened before anything else, so the ingress span carries the real start time
  // and the request body is captured before the agent layer rewrites it. With capture off
  // this is the shared no-op singleton and allocates nothing (spec §6.4, AC-16).
  const trace = openTrace({
    protocol,
    path,
    model,
    stream,
    userId: options.ownerUserId ?? null,
    apiKeyId,
    conversationKey: options.conversationHint ?? null,
    client: request.headers.get('user-agent'),
  });
  recordIngress(trace, { body, headers: request.headers, stream, model, protocol, path });
  // The agent layer decides first and never throws: with it off, `agent.body` is `body` itself
  // and the response is left untouched (invariant I-1).
  let agent = beginAgentTurn({
    protocol,
    request,
    body,
    apiKeyId,
    ownerUserId: options.ownerUserId ?? null,
    conversationHint: options.conversationHint ?? null,
    trace,
  });
  // Preflight (opt-in per administrator): wait, bounded, for a review of this very request.
  if (agent.preflight) agent = await agent.preflight.run(request.signal);
  const logBase: RelayLogBase = {
    protocol,
    path,
    model,
    apiKeyId,
    stream,
    agentApplied: agent.applied,
    // Spread by `draftFor()`, so every log row of this request links to its evidence.
    traceId: trace.traceId || null,
  };

  // C-TRACE (spec defect D-1): park the trace write *before* the relay runs. The log row - and
  // therefore the flush - is written inside the relay, while the parsed answer can only arrive
  // once the client has read the response. This has to come first: a buffered call writes its
  // log row (and flushes) inside `relayPlain()`, so parking afterwards left the answer with
  // nowhere to go and every non-streaming request lost its response evidence.
  trace.awaitTap();
  const route = findRouteForBody(agent.body);
  const result = route
    ? await relayThroughRoute({
        route,
        protocol,
        path,
        request,
        body: agent.body,
        stream,
        apiKeyId,
        fetchImpl,
        startedAt,
        agentApplied: agent.applied,
        trace,
      })
    : await relayPlain({
        options: { ...options, body: agent.body },
        path,
        stream,
        startedAt,
        logBase,
        trace,
      });
  // Record the verdict of the request as a whole (status, `x-aragon-agent`, byte counts) before
  // the answer is observed: a failed or body-less upstream seals the trace synchronously below,
  // and a flush that ran first would store a trace with a null status.
  trace.finish({
    status: result.log.status || null,
    routeModel: result.log.routeModel ?? null,
    upstreamModel: result.log.upstreamModel ?? null,
    agentApplied: agent.applied,
  });
  // Sealing happens in the observer; the recorder's 30 s ceiling is the backstop for a client
  // that never reads its own stream.
  const response = agent.active
    ? agent.tap(result.response, stream)
    : observeResponse(result.response, trace, protocol, stream);
  return { ...result, response };
}

/**
 * Install the response observer when the agent layer is *not* active.
 *
 * Before this, the tap that records the parsed answer existed only on requests the agent layer
 * touched - so a plain relay request, the overwhelming majority, had no observer at all and its
 * response panel was empty. `tapResponse()` is byte-exact and pull-based, so this adds an
 * observer without changing a byte or delaying the first one (spec §10 forbids `clone()`).
 */
function observeResponse(
  response: Response,
  trace: ReturnType<typeof openTrace>,
  protocol: RelayOptions['protocol'],
  stream: boolean,
): Response {
  if (isNoopTrace(trace)) return response;
  return tapResponse(response, { protocol, stream, applied: null }, (outcome) => {
    recordResponseOutcome(trace, outcome);
    // The parsed answer was the last piece of evidence: release the parked flush (defect D-1).
    trace.seal();
  });
}

/**
 * The plain (non-routed) half of {@link relay}: pick the provider, send through its credential
 * pool and answer the client, writing the log row on the way out.
 */
async function relayPlain(context: PlainCallContext): Promise<RelayResult> {
  const { options, path, stream, startedAt, logBase } = context;
  const { protocol, body } = options;
  const call = await callPlainProvider(context);
  if (call.kind === 'finished') return call.result;
  const { upstream, provider, secrets } = call;
  // Every key the pool tried: anything derived from the answer is scrubbed with all of
  // them before it can reach a log, an admin response or a client (`ar-...` holders have
  // the lowest privilege).
  const redactError = (value: string): string => redactSecrets(value, secrets);

  const providerInfo = { id: provider.id, name: provider.name };

  const responseHeaders = buildClientHeaders(upstream.headers, stream);
  redactHeaderValues(responseHeaders, secrets);
  // C9: a `stream: true` call is answered as SSE even when a (mis)configured
  // upstream labelled its successful body differently — the client asked for an
  // event stream, and `buildClientHeaders` only fills the type in when the
  // upstream sent none. Error statuses keep the upstream type (a JSON error body
  // must not be advertised as SSE), and a null-body status (204/205/304) carries
  // no payload at all, so it never gets an event-stream label.
  if (stream && upstream.ok && !hasNullBodyStatus(upstream.status)) {
    responseHeaders.set('content-type', 'text/event-stream; charset=utf-8');
  }
  const bodyModel = modelFromBody(body);
  // A hostile upstream could echo the credential in the reason phrase too.
  const statusText = clientStatusText(upstream.statusText, secrets);

  if (!stream) {
    // A successful body is buffered so it can be replayed byte-for-byte (usage
    // extraction needs it anyway). The buffer is bounded: a body over the budget
    // is streamed through instead of held in memory, so a hostile upstream cannot
    // exhaust the gateway. An *error* body goes through the bounded reader the
    // streaming path uses: small payloads only, and the cap keeps a hostile
    // upstream from exhausting memory with a huge error page.
    const isError = upstream.status >= 400;
    // 204/205/304 carry no payload: buffering them is pointless, and forwarding a
    // body for them is illegal (see `relayResponse`).
    const nullBody = hasNullBodyStatus(upstream.status);
    let bytes: Uint8Array | null = null;
    let text = '';
    let errorComplete = true;
    let oversizeStream: ReadableStream<Uint8Array> | null = null;
    if (nullBody) {
      // A non-null body on a null-body status would be a protocol violation;
      // release it instead of holding the connection open.
      await cancelUpstreamBody(upstream.body);
    } else if (isError) {
      if (upstream.body) {
        const buffered = await bufferErrorBody(upstream.body, redactError);
        text = buffered.text;
        errorComplete = buffered.complete;
      }
    } else {
      try {
        const buffered: SuccessBody = upstream.body
          ? await bufferSuccessBody(upstream.body, getMaxBufferedResponseBytes())
          : { kind: 'buffered', bytes: new Uint8Array(0) };
        if (buffered.kind === 'passthrough') {
          oversizeStream = buffered.stream;
        } else {
          bytes = buffered.bytes;
          text = new TextDecoder().decode(buffered.bytes);
        }
      } catch (error) {
        const described = describeFetchError(error);
        described.message = redactError(described.message);
        const draft = draftFor(logBase, {
          model: bodyModel,
          upstream: provider.name,
          status: described.status,
          latencyMs: Date.now() - startedAt,
          error: described.message,
        });
        persistLog(draft);
        return { response: clientError(described.message, described.status, described.type), log: draft, provider: providerInfo };
      }
    }

    if (oversizeStream) {
      // Over the buffering budget: pass the body through untouched (prefix already
      // replayed by `bufferSuccessBody`) and log the call without token counts,
      // which cannot be extracted without buffering.
      const draft = draftFor(logBase, {
        model: bodyModel,
        upstream: provider.name,
        status: upstream.status,
        latencyMs: Date.now() - startedAt,
      });
      persistLog(draft);
      return {
        response: relayResponse(upstream.status, statusText, responseHeaders, oversizeStream),
        log: draft,
        provider: providerInfo,
      };
    }

    const usage = parseUsageFromJson(protocol, text);
    const draft = draftFor(logBase, {
      model: usage.model ?? bodyModel,
      upstream: provider.name,
      status: upstream.status,
      latencyMs: Date.now() - startedAt,
      inputTokens: usage.inputTokens > 0 ? usage.inputTokens : null,
      outputTokens: usage.outputTokens > 0 ? usage.outputTokens : null,
      error: isError
        ? redactPreview(text, secrets, ERROR_PREVIEW_LIMIT, `upstream responded ${upstream.status}`)
        : null,
    });
    persistLog(draft);

    if (isError && (!errorComplete || text.trim().length === 0)) {
      // A cut error body could split the credential so it no longer matches the
      // redaction: answer with a synthetic, credential-free error instead. The log
      // row keeps the (redacted) preview for diagnostics. An upstream error with no
      // usable body at all is answered the same way: a bare status with an empty
      // body gives a client SDK nothing to report (every error path must stay a
      // structured, actionable `{type,error{type,message}}` body).
      return {
        response: clientError(`upstream responded ${upstream.status}`, upstream.status, 'api_error'),
        log: draft,
        provider: providerInfo,
      };
    }

    // C9's byte-for-byte passthrough covers *successful* calls. An upstream error
    // body is not part of that contract, and an upstream (a self-hosted gateway in
    // particular) may echo the x-api-key / Authorization value it was given inside
    // that body. The client holds the lowest-privilege credential (`ar-...`), so
    // forwarding the echo verbatim would hand it the operator's upstream key and
    // let it bypass this gateway's quota and revocation. Redact before returning.
    const clientBody: Uint8Array<ArrayBuffer> | null = nullBody
      ? null
      : isError
        ? new TextEncoder().encode(redactSecrets(text, secrets))
        : (bytes as Uint8Array<ArrayBuffer> | null);
    return {
      // `relayResponse` keeps a null-body status body-less, so the client receives
      // exactly the status recorded in the row above instead of a 502 born from a
      // `Response` constructor `TypeError`.
      response: relayResponse(upstream.status, statusText, responseHeaders, clientBody),
      log: draft,
      provider: providerInfo,
    };
  }

  // --- streaming (SSE passthrough) -------------------------------------------
  // Residual risk (accepted by C9): a *successful* (2xx) upstream body is piped
  // through byte-for-byte, so an upstream that echoes its own credential inside a
  // successful SSE payload would still reach the client. Scrubbing success bodies
  // is impossible without buffering them, which C9 forbids. Error responses are
  // the practical reflection vector and are scrubbed below (and in the non-stream
  // branch above); response headers and the reason phrase are scrubbed as well.
  const nullBody = hasNullBodyStatus(upstream.status);
  const draft = draftFor(logBase, {
    // A null-body status (204/205/304) is a *normal* upstream answer — the client
    // receives that very status — so it is not logged as an error. Everything else
    // outside 2xx is.
    model: bodyModel,
    upstream: provider.name,
    status: upstream.status,
    error: upstream.ok || nullBody ? null : `upstream responded ${upstream.status}`,
    stream: true,
  });

  const upstreamBody = upstream.body;

  if (nullBody) {
    // The client asked for SSE, but the upstream answered with a status that cannot
    // carry a body: there is no event stream to pipe, and the `Response`
    // constructor rejects one for 204/205/304. Answer with the upstream status and
    // no body, and record that same status (error stays null: nothing failed).
    await cancelUpstreamBody(upstreamBody);
    draft.latencyMs = Date.now() - startedAt;
    persistLog(draft);
    return {
      response: relayResponse(upstream.status, statusText, responseHeaders, null),
      log: draft,
      provider: providerInfo,
    };
  }

  // An upstream *error* response is not part of C9's chunk-by-chunk passthrough
  // guarantee: that guarantee exists so a successful SSE answer streams without
  // buffering. Error payloads are small, and an upstream (self-hosted gateways in
  // particular) may echo the x-api-key / Authorization value it received inside
  // them. Replying with those bytes verbatim would hand the operator's upstream
  // credential to the lowest-privilege party — the `ar-...` client — who could
  // then consume the upstream's quota directly, past this gateway's limits and
  // revocation. So: buffer the bounded error body, scrub it, then answer with the
  // redacted text (still `text/event-stream` when the payload is SSE shaped).
  if (upstream.status >= 400) {
    let raw = '';
    let complete = true;
    if (upstreamBody) {
      const buffered = await bufferErrorBody(upstreamBody, redactError);
      raw = buffered.text;
      complete = buffered.complete;
    }

    draft.latencyMs = Date.now() - startedAt;
    draft.error = redactPreview(raw, secrets, ERROR_PREVIEW_LIMIT, `upstream responded ${upstream.status}`);

    if (!complete || raw.trim().length === 0) {
      // Never forward a partially read error body (a cut could split the credential
      // so it no longer matches the redaction), and never answer an error status
      // with an empty body: both cases get a synthetic, credential-free structured
      // error so a client SDK always has `{type,error:{type,message}}` to report.
      persistLog(draft);
      return {
        response: clientError(`upstream responded ${upstream.status}`, upstream.status, 'api_error'),
        log: draft,
        provider: providerInfo,
      };
    }

    persistLog(draft);
    return {
      // The bounded error body is forwarded only after the credential is scrubbed
      // out of it; the content type stays whatever the upstream sent (JSON stays
      // JSON, SSE stays SSE).
      response: relayResponse(
        upstream.status,
        statusText,
        responseHeaders,
        new TextEncoder().encode(redactSecrets(raw, secrets)),
      ),
      log: draft,
      provider: providerInfo,
    };
  }

  if (!upstreamBody) {
    draft.latencyMs = Date.now() - startedAt;
    persistLog(draft);
    return {
      // No body from the upstream: answer with an explicitly empty one.
      response: relayResponse(upstream.status, statusText, responseHeaders, null),
      log: draft,
      provider: providerInfo,
    };
  }

  const decoder = new TextDecoder();
  const usage: UsageSnapshot = { inputTokens: 0, outputTokens: 0, model: bodyModel };
  let pending = '';
  let finalized = false;

  /**
   * Persist the log row exactly once, either when the stream ends (`flush`) or
   * when the client disconnects (`cancel`).
   */
  const finalize = (disconnectMessage?: string): void => {
    if (finalized) return;
    finalized = true;
    draft.latencyMs = Date.now() - startedAt;
    draft.model = usage.model ?? bodyModel;
    draft.inputTokens = usage.inputTokens > 0 ? usage.inputTokens : null;
    draft.outputTokens = usage.outputTokens > 0 ? usage.outputTokens : null;
    if (disconnectMessage) draft.error = disconnectMessage;
    persistLog(draft);
  };

  const reader = upstreamBody.getReader();

  // Source leg: hand over upstream chunks one at a time (never the whole body),
  // so a slow client applies backpressure instead of buffering in memory.
  const source = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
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

  // Transform leg: byte-exact passthrough plus SSE usage accumulation.
  const transformer = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      // Byte-exact passthrough first: the client never waits for buffering.
      controller.enqueue(chunk);
      try {
        const text = decoder.decode(chunk, { stream: true });
        pending += text;
        if (pending.length > MAX_SSE_BUFFER) {
          // Defensive: an upstream that never emits newlines must not grow unbounded.
          pending = pending.slice(-MAX_SSE_BUFFER);
        }
        let newlineIndex = pending.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = pending.slice(0, newlineIndex).replace(/\r$/, '');
          pending = pending.slice(newlineIndex + 1);
          if (line.startsWith('data:')) {
            applySseData(protocol, line.slice(5).trim(), usage);
          }
          newlineIndex = pending.indexOf('\n');
        }
      } catch (error) {
        console.error('[relay] unable to parse SSE chunk:', error);
      }
    },
    flush() {
      try {
        const tail = pending.trim();
        if (tail.startsWith('data:')) applySseData(protocol, tail.slice(5).trim(), usage);
      } catch {
        // ignore malformed trailing data
      }
      finalize();
    },
  });

  return {
    // SSE keeps streaming byte-for-byte; `relayResponse` only guarantees the
    // status is legal for the body it is given.
    response: relayResponse(upstream.status, statusText, responseHeaders, source.pipeThrough(transformer)),
    log: draft,
    provider: providerInfo,
  };
}
