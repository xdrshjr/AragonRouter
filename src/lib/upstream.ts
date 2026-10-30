import { getAnthropicDefaultVersion, getRelayTimeoutMs } from '@/lib/env';
import type { Protocol } from '@/lib/types';

/** Request paths per protocol (C9). */
export const RELAY_PATHS: Record<Protocol, string> = {
  anthropic: '/v1/messages',
  openai: '/v1/chat/completions',
};

export const MODELS_PATH = '/v1/models';

/**
 * Inbound headers that must never reach an upstream:
 * client credentials, hop-by-hop headers and anything host/body related.
 */
export const STRIPPED_INBOUND_HEADERS = [
  'authorization',
  'x-api-key',
  'proxy-authorization',
  'cookie',
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'content-encoding',
  'accept-encoding',
  'te',
  'trailer',
  'upgrade',
  'expect',
] as const;

/** Response headers that must not be forwarded verbatim. */
export const STRIPPED_RESPONSE_HEADERS = [
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'set-cookie',
] as const;

/**
 * Join a provider `baseUrl` with a protocol path without duplicating `/v1`.
 * `https://api.anthropic.com` + `/v1/messages` -> `https://api.anthropic.com/v1/messages`
 * `https://host/v1`            + `/v1/messages` -> `https://host/v1/messages`
 */
export function joinUpstreamUrl(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const relative = path.startsWith('/') ? path : `/${path}`;
  if (base.endsWith('/v1') && relative.startsWith('/v1/')) {
    return `${base}${relative.slice(3)}`;
  }
  if (base.endsWith('/v1') && relative === '/v1') {
    return base;
  }
  return `${base}${relative}`;
}

/** Credential headers injected per protocol (C9). */
export function upstreamAuthHeaders(
  protocol: Protocol,
  apiKey: string,
  inbound?: Headers,
): Record<string, string> {
  if (protocol === 'anthropic') {
    const version = inbound?.get('anthropic-version')?.trim() || getAnthropicDefaultVersion();
    return {
      'x-api-key': apiKey,
      'anthropic-version': version,
    };
  }
  return {
    authorization: `Bearer ${apiKey}`,
  };
}

function isStripped(name: string): boolean {
  const lower = name.toLowerCase();
  return (STRIPPED_INBOUND_HEADERS as readonly string[]).includes(lower);
}

/**
 * Build the header set sent upstream: client headers minus credentials and
 * hop-by-hop fields, plus the provider credentials for `protocol`.
 *
 * `stream` is the relay's resolved decision (an explicit `body.stream` wins over
 * the inbound `Accept` header, see `wantsStream`), so the upstream is always told
 * what the gateway actually expects back. Without this a client that sends only
 * `{"stream": true}` and no `Accept` header — the common SDK shape — would be
 * served as SSE while the upstream was asked for JSON.
 */
export function buildUpstreamHeaders(
  protocol: Protocol,
  apiKey: string,
  inbound: Headers,
  stream = false,
): Headers {
  const headers = new Headers();
  inbound.forEach((value, name) => {
    if (isStripped(name)) return;
    try {
      headers.set(name, value);
    } catch {
      // ignore header values that are not representable upstream
    }
  });
  headers.set('content-type', 'application/json');
  // `stream` is already the resolved decision (an explicit `body.stream` wins over
  // the inbound `Accept` header — see `wantsStream`), so deriving the header from
  // it alone keeps the two in sync in both directions: no `Accept` header with
  // `body.stream: true`, and no SSE request behind an `Accept: text/event-stream`
  // header paired with `body.stream: false`.
  headers.set('accept', stream ? 'text/event-stream' : 'application/json');
  for (const [name, value] of Object.entries(upstreamAuthHeaders(protocol, apiKey, inbound))) {
    headers.set(name, value);
  }
  return headers;
}

/** Marker substituted for a credential that would otherwise be echoed. */
export const REDACTED_PLACEHOLDER = '[redacted]';

/**
 * A value shorter than this is only redacted on token boundaries: replacing a
 * two character needle everywhere would destroy the surrounding message.
 */
const MIN_SUBSTRING_REDACT_LENGTH = 4;

/**
 * Token shapes that always look like a credential, independent of whether we
 * know the secret. Applied as defence in depth for upstreams that answer with
 * `Authorization: Bearer <token>` style diagnostics.
 */
const BEARER_TOKEN_PATTERN =
  /(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*[0-9._~+/=-])[A-Za-z0-9._~+/=-]{8,}/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Plain, percent-encoded and JSON-escaped renderings of one secret. */
function secretVariants(secret: string): string[] {
  const variants = new Set<string>();
  variants.add(secret);
  const escaped = JSON.stringify(secret);
  if (escaped.length > 2) variants.add(escaped.slice(1, -1));
  try {
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) variants.add(encoded);
  } catch {
    // encodeURIComponent throws on lone surrogates; the raw variant still covers it.
  }
  return [...variants];
}

/**
 * Remove every occurrence of the given credentials from `text`.
 *
 * Upstreams (and self-hosted gateways in particular) sometimes echo the
 * `x-api-key` / `Authorization` value back inside an error body. That text ends
 * up in an admin-visible `message` or in `request_logs.error`, so it must be
 * scrubbed before it is stored or returned: no admin response may ever contain
 * an upstream plaintext key.
 */
export function redactSecrets(text: string, secrets: Array<string | null | undefined>): string {
  if (!text) return text;
  let result = text;
  const seen = new Set<string>();
  for (const raw of secrets) {
    if (typeof raw !== 'string') continue;
    const secret = raw.trim();
    if (secret.length === 0) continue;
    for (const variant of secretVariants(secret)) {
      if (seen.has(variant)) continue;
      seen.add(variant);
      if (variant.length >= MIN_SUBSTRING_REDACT_LENGTH) {
        result = result.replace(new RegExp(escapeRegExp(variant), 'gi'), REDACTED_PLACEHOLDER);
      } else {
        // Short secret: only replace it when it stands alone as a token.
        result = result.replace(
          new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(variant)}(?![A-Za-z0-9])`, 'g'),
          REDACTED_PLACEHOLDER,
        );
      }
    }
  }
  return result.replace(BEARER_TOKEN_PATTERN, `$1${REDACTED_PLACEHOLDER}`);
}

/**
 * Redact, flatten to a single line and cut to `limit` characters — the exact
 * shape stored in `request_logs.error` / returned by the provider test.
 * Redaction runs before truncation so a cut can never expose a key prefix.
 */
export function redactPreview(
  text: string,
  secrets: Array<string | null | undefined>,
  limit: number,
  fallback = '',
): string {
  const flattened = redactSecrets(text, secrets).replace(/\s+/g, ' ').trim();
  const sliced = flattened.slice(0, Math.max(0, limit));
  return sliced || fallback;
}

/** Copy upstream response headers while dropping transport-level ones. */
export function buildClientHeaders(upstream: Headers, stream: boolean): Headers {
  const headers = new Headers();
  const stripped = STRIPPED_RESPONSE_HEADERS as readonly string[];
  upstream.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (stripped.includes(lower)) return;
    try {
      headers.set(name, value);
    } catch {
      // ignore
    }
  });
  if (!headers.has('content-type')) {
    headers.set('content-type', stream ? 'text/event-stream; charset=utf-8' : 'application/json');
  }
  if (stream) {
    headers.set('cache-control', 'no-cache, no-transform');
    headers.set('x-accel-buffering', 'no');
  }
  return headers;
}

/**
 * True when the client asked for server-sent events.
 * An explicit `stream` field in the JSON body always wins; otherwise the
 * `Accept` header decides.
 */
export function wantsStream(body: unknown, request: Request): boolean {
  if (body && typeof body === 'object' && 'stream' in body) {
    return (body as { stream?: unknown }).stream === true;
  }
  return (request.headers.get('accept') ?? '').includes('text/event-stream');
}

/* ================================================================== *
 * Response construction (shared by the plain and the routed path).
 *
 * A `Response` cannot be built for every upstream answer: 204/205/304 have
 * no body by definition and the constructor rejects a status outside
 * 200-599. Both rules live here so every caller - plain relay, routed relay,
 * tests - applies the same one.
 * ================================================================== */

/**
 * Statuses the Fetch standard defines as *null body* statuses.
 *
 * A `Response` for one of them can never carry a body, and
 * `new Response(body, { status: 204 })` throws a `TypeError` even when `body` is
 * a zero-length `Uint8Array`. Forwarding the (empty) upstream buffer therefore
 * made the relay throw on a perfectly valid upstream answer, and the route's
 * `catch` turned it into a 502 while `request_logs` already held the upstream
 * status with `error = null` - a self-contradicting pair for whoever reads the
 * console.
 */
const NULL_BODY_STATUSES: readonly number[] = [204, 205, 304];

/** True when `status` cannot carry a response body (204 / 205 / 304). */
export function hasNullBodyStatus(status: number): boolean {
  return NULL_BODY_STATUSES.includes(status);
}

/**
 * Status range the `Response` constructor accepts (200-599 inclusive).
 *
 * `relay()` must never build a `Response` from an upstream answer it cannot
 * represent, because the row in `request_logs` is already being written with the
 * upstream status. The constructor throws a `RangeError` for any status outside
 * this range - a 1xx interim status leaked by a proxy, a non-HTTP status such as
 * `0`, or a bogus 6xx - so such an answer is rejected up front: the client gets a
 * 502 *and* the row records that same 502.
 */
export const RESPONSE_STATUS_MIN = 200;
export const RESPONSE_STATUS_MAX = 599;

/** True when the Fetch `Response` constructor accepts `status`. */
export function isRelayableStatus(status: number): boolean {
  return Number.isInteger(status) && status >= RESPONSE_STATUS_MIN && status <= RESPONSE_STATUS_MAX;
}

/**
 * Headers that announce a payload. A null-body response cannot carry one, so
 * they are dropped instead of being advertised to a client SDK that would then
 * wait for - or try to parse - a body that can never arrive.
 */
const PAYLOAD_HEADERS: readonly string[] = [
  'content-type',
  'content-encoding',
  'content-length',
  'content-range',
  'trailer',
  'transfer-encoding',
];

/** True when `body` carries no bytes (a zero-length buffer or nothing at all). */
function isEmptyBody(body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> | null): boolean {
  if (body === null) return true;
  return body instanceof Uint8Array && body.byteLength === 0;
}

/**
 * Build the `Response` handed back to the client.
 *
 * The body is `null` for a null-body status (204/205/304) - the only shape those
 * statuses accept - and for an empty buffer, which states "there is no payload"
 * unambiguously. Every response the relay creates goes through here, so no code
 * path can reintroduce the body-on-204 `TypeError`, and the status the client
 * receives is always the status the log row records.
 *
 * `status` must already be one the constructor accepts: callers reject an
 * upstream answer outside 200-599 with a logged 502 (see `isRelayableStatus`)
 * before any `Response` is built, so this function can never throw a `RangeError`
 * after a row has been persisted.
 */
export function relayResponse(
  status: number,
  statusText: string,
  headers: Headers,
  body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array> | null,
): Response {
  const nullBody = hasNullBodyStatus(status);
  if (nullBody) {
    for (const name of PAYLOAD_HEADERS) headers.delete(name);
  }
  const payload = nullBody || isEmptyBody(body) ? null : body;
  return new Response(payload, { status, statusText, headers });
}

/**
 * Release an upstream body the relay is not going to consume, so a null-body
 * status does not leave a response body dangling on the connection.
 */
export async function cancelUpstreamBody(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (!body) return;
  try {
    await body.cancel();
  } catch {
    // already closed or errored: nothing to release
  }
}

/* ================================================================== *
 * C-ROUTE-RELAY: request shaping and response model rewriting.
 *
 * A route hides its pool behind one public model name. Two rules keep that
 * illusion honest and neither may break a client:
 *  - the outbound body names the real upstream model and, when the route
 *    carries one, gets its system prompt injected;
 *  - the inbound response names the public model - but only where a JSON
 *    field can be rewritten in place. Anything unparseable, oversized or
 *    unexpected is passed through untouched: leaking the upstream name is
 *    always better than corrupting a client's stream.
 * ================================================================== */

/** Everything {@link rewriteRequestBody} needs to shape one outbound body. */
export interface RouteBodyRewriteInput {
  protocol: Protocol;
  /** The client's parsed body. It is never mutated. */
  body: Record<string, unknown>;
  /** Real upstream model identifier of the target being attempted. */
  upstreamModelId: string;
  /** `route.systemPrompt`; `null`/blank means "leave the body's system prompt alone". */
  systemPrompt: string | null;
}

/** Trim a configured system prompt; a blank one means "do not inject". */
function normalizeSystemPrompt(systemPrompt: string | null): string | null {
  if (typeof systemPrompt !== 'string') return null;
  const trimmed = systemPrompt.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Anthropic system prompt: a string is concatenated (route prompt first, the
 * client's text second, separated by a blank line), an array of content blocks
 * gets the route prompt prepended as one more `text` block, and an absent
 * system field simply becomes the route prompt.
 */
function injectAnthropicSystem(existing: unknown, prompt: string): unknown {
  if (typeof existing === 'string') {
    return existing.trim().length === 0 ? prompt : `${prompt}\n\n${existing}`;
  }
  if (Array.isArray(existing)) return [{ type: 'text', text: prompt }, ...existing];
  return prompt;
}

/**
 * OpenAI system prompt: prepended as the first chat message. A body whose
 * `messages` is not an array is left alone - inventing a message list would
 * change a malformed request into a different malformed request.
 */
function injectOpenAiSystem(messages: unknown, prompt: string): unknown {
  if (!Array.isArray(messages)) return messages;
  return [{ role: 'system', content: prompt }, ...messages];
}

/**
 * C-ROUTE-RELAY: the body to send upstream for one route target.
 *
 * Returns a shallow copy: `model` is always the target's real upstream model id, and
 * the route's system prompt is injected in the shape the inbound protocol uses. The
 * client's object (and every nested array it owns) is left untouched, so the same
 * parsed body can be re-shaped for the next attempt of a failover.
 *
 * @param input protocol, parsed body, target model id and the route's system prompt.
 * @returns a new body object; the input is never mutated.
 */
export function rewriteRequestBody(input: RouteBodyRewriteInput): Record<string, unknown> {
  const body: Record<string, unknown> = { ...input.body, model: input.upstreamModelId };
  const prompt = normalizeSystemPrompt(input.systemPrompt);
  if (prompt === null) return body;
  if (input.protocol === 'anthropic') {
    return { ...body, system: injectAnthropicSystem(input.body.system, prompt) };
  }
  return { ...body, messages: injectOpenAiSystem(input.body.messages, prompt) };
}

/**
 * C-ROUTE-RELAY: how one upstream answer should be treated by the relay.
 *
 * `success` - the target served the request (2xx, or a null-body status such as 204);
 * `retry` - the target itself failed (network-adjacent 408, rate limited 429, any 5xx)
 * and the next pool member may still answer;
 * `final` - a non-429 4xx: the request is the problem, so retrying elsewhere would only
 * multiply the same error.
 */
export type UpstreamStatusVerdict = 'success' | 'retry' | 'final';

/**
 * C-ROUTE-RELAY: classify an upstream status for failover.
 *
 * 408 and 429 are the two 4xx codes an upstream uses to say "not now"; every other 4xx
 * says "your request is wrong", which no other pool member can fix.
 */
export function classifyUpstreamStatus(status: number): UpstreamStatusVerdict {
  if (status >= 200 && status < 300) return 'success';
  if (hasNullBodyStatus(status)) return 'success';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  // 1xx/interim and out-of-range statuses are broken upstream answers, not client
  // errors: try the next member before giving up on the pool.
  if (status < 200 || status > 599) return 'retry';
  return 'final';
}

/**
 * Rewrite the model names carried by one parsed JSON payload, in place.
 *
 * Two shapes exist in the wild and both must end up naming the public model: a
 * top-level `model` (every OpenAI chunk and every Anthropic message) and
 * `message.model` (Anthropic's `message_start` envelope).
 *
 * @returns true when at least one field was rewritten.
 */
function rewriteModelFields(record: Record<string, unknown>, publicModelId: string): boolean {
  let changed = false;
  if (typeof record.model === 'string' && record.model !== publicModelId) {
    record.model = publicModelId;
    changed = true;
  }
  const message = record.message;
  if (message && typeof message === 'object' && !Array.isArray(message)) {
    const envelope = message as Record<string, unknown>;
    if (typeof envelope.model === 'string' && envelope.model !== publicModelId) {
      envelope.model = publicModelId;
      changed = true;
    }
  }
  return changed;
}

/**
 * C-ROUTE-RELAY: rewrite the model name inside one JSON document.
 *
 * @returns the re-serialised document when at least one model field changed, or
 *   `null` when the text is not a JSON object, cannot be parsed, or carries no
 *   model field. `null` means "pass the original bytes through": an unparseable
 *   payload must never be replaced by a reconstruction of it.
 */
export function rewriteModelInJsonText(text: string, publicModelId: string): string | null {
  if (!text || publicModelId.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const changed = rewriteModelFields(parsed as Record<string, unknown>, publicModelId);
  if (!changed) return null;
  try {
    return JSON.stringify(parsed);
  } catch {
    // A payload that cannot be re-serialised (a cycle cannot come from JSON.parse,
    // but a hostile `toJSON` hook could) is forwarded as it arrived.
    return null;
  }
}

/**
 * C-ROUTE-RELAY: rewrite the model name inside one SSE line.
 *
 * The line keeps its exact `data:` prefix and surrounding whitespace; only the JSON
 * payload is re-serialised, and only when a model field was actually rewritten.
 *
 * @param line one complete SSE line **without** its line terminator.
 * @returns the rewritten line, or `null` when the line is not a rewritable `data:`
 *   event (comment, `event:`/`id:` field, `[DONE]`, unparseable JSON) and must be
 *   forwarded byte for byte.
 */
export function rewriteModelInSseLine(line: string, publicModelId: string): string | null {
  const separator = line.indexOf(':');
  if (separator === -1) return null;
  if (line.slice(0, separator).trim() !== 'data') return null;
  const raw = line.slice(separator + 1);
  const leading = /^\s*/.exec(raw)?.[0] ?? '';
  const trailing = /\s*$/.exec(raw)?.[0] ?? '';
  const payload = raw.slice(leading.length, raw.length - trailing.length);
  if (payload.length === 0 || payload === '[DONE]') return null;
  const rewritten = rewriteModelInJsonText(payload, publicModelId);
  if (rewritten === null) return null;
  return `${line.slice(0, separator)}:${leading}${rewritten}${trailing}`;
}

/* ================================================================== *
 * Upstream body handling: bounded buffering, usage extraction and the
 * SSE line rewriter.
 *
 * Everything here is dictated by the upstream, not by the gateway: error and
 * success bodies are buffered with a cap so a hostile upstream cannot exhaust
 * memory, and a streamed answer is parsed line by line without being re-framed.
 * ================================================================== */

/** Token/model figures observed on an upstream response. */
export interface UsageSnapshot {
  inputTokens: number;
  outputTokens: number;
  model: string | null;
}

/** Same budget the `request_logs.model` column accepts. */
const USAGE_MODEL_MAX_LENGTH = 200;

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.trunc(value);
  return null;
}

function mergeUsage(snapshot: UsageSnapshot, usage: unknown): void {
  if (!usage || typeof usage !== 'object') return;
  const record = usage as Record<string, unknown>;
  const input = readFiniteNumber(record.input_tokens) ?? readFiniteNumber(record.prompt_tokens);
  const output = readFiniteNumber(record.output_tokens) ?? readFiniteNumber(record.completion_tokens);
  if (input !== null) snapshot.inputTokens = Math.max(snapshot.inputTokens, input);
  if (output !== null) snapshot.outputTokens = Math.max(snapshot.outputTokens, output);
}

function mergeModel(snapshot: UsageSnapshot, value: unknown): void {
  if (typeof value === 'string' && value.length > 0) {
    snapshot.model = value.slice(0, USAGE_MODEL_MAX_LENGTH);
  }
}

/**
 * Apply one SSE `data:` payload to the usage snapshot.
 * Handles Anthropic `message_start` / `message_delta` and OpenAI usage chunks.
 */
export function applySseData(protocol: Protocol, data: string, snapshot: UsageSnapshot): void {
  if (!data || data === '[DONE]') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;
  const event = parsed as Record<string, unknown>;
  mergeModel(snapshot, event.model);
  if (protocol === 'anthropic') {
    const message = event.message;
    if (message && typeof message === 'object') {
      const messageRecord = message as Record<string, unknown>;
      mergeModel(snapshot, messageRecord.model);
      mergeUsage(snapshot, messageRecord.usage);
    }
  }
  mergeUsage(snapshot, event.usage);
}

/** Extract usage (and model) from a buffered JSON response body. */
export function parseUsageFromJson(protocol: Protocol, text: string): UsageSnapshot {
  const snapshot: UsageSnapshot = { inputTokens: 0, outputTokens: 0, model: null };
  if (!text) return snapshot;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return snapshot;
  }
  if (!parsed || typeof parsed !== 'object') return snapshot;
  const record = parsed as Record<string, unknown>;
  mergeModel(snapshot, record.model);
  if (protocol === 'anthropic') {
    const message = record.message;
    if (message && typeof message === 'object') {
      mergeUsage(snapshot, (message as Record<string, unknown>).usage);
    }
  }
  mergeUsage(snapshot, record.usage);
  return snapshot;
}

/**
 * Upper bound (in characters) for an upstream *error* body that is buffered so
 * it can be redacted before it is handed to the client. Error payloads are small
 * (a few hundred bytes); the cap only exists so a hostile upstream cannot make
 * the gateway buffer without limit. A body that exceeds it is not forwarded at
 * all (see `bufferErrorBody`), because a cut could split the credential so it no
 * longer matches the redaction.
 */
const ERROR_BODY_BUFFER_LIMIT = 256 * 1024;

export interface BufferedErrorBody {
  text: string;
  /** False when the body was cut short or the upstream stream failed. */
  complete: boolean;
}

/**
 * Buffer an upstream error body (bounded) so it can be scrubbed before it is
 * forwarded. A partial body is never forwarded: `complete === false` forces the
 * caller to answer with a synthetic error instead of upstream bytes.
 *
 * `redactReason` keeps the diagnostic out of the server log unredacted: an
 * upstream reset message can quote the credential it was rejected with.
 */
export async function bufferErrorBody(
  body: ReadableStream<Uint8Array>,
  redactReason: (value: string) => string,
): Promise<BufferedErrorBody> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let complete = true;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      text += decoder.decode(value, { stream: true });
      if (text.length > ERROR_BODY_BUFFER_LIMIT) {
        // Too large to reason about safely: stop reading and let the caller answer
        // with a synthetic error instead of (possibly cut) upstream bytes.
        complete = false;
        text = text.slice(0, ERROR_BODY_BUFFER_LIMIT);
        break;
      }
    }
    if (complete) text += decoder.decode();
  } catch (error) {
    // Reading the error body failed (reset, timeout, client gone). Keep whatever
    // was decoded, but never relay an unscrubbed/partial body.
    complete = false;
    console.error('[relay] unable to buffer the upstream error body:', redactReason(String(error)));
  } finally {
    try {
      await reader.cancel();
    } catch {
      // already closed / errored
    }
  }
  return { text, complete };
}

/**
 * Outcome of buffering a *successful* non-streaming upstream body.
 *
 * `buffered` carries the complete body (needed for usage extraction and for
 * byte-for-byte replay). `passthrough` is used when the body exceeds the memory
 * budget: the already-read prefix is replayed and the remainder is streamed, so a
 * hostile upstream cannot make the gateway buffer without limit and the client
 * still receives every byte.
 */
export type SuccessBody =
  | { kind: 'buffered'; bytes: Uint8Array }
  | { kind: 'passthrough'; stream: ReadableStream<Uint8Array> };

/**
 * Buffer an upstream success body up to `limitBytes`. Anything larger is handed
 * back as a stream starting with the bytes already consumed, so nothing is lost
 * and nothing unbounded is held in memory.
 */
export async function bufferSuccessBody(
  body: ReadableStream<Uint8Array>,
  limitBytes: number,
): Promise<SuccessBody> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > limitBytes) {
      // Over budget: replay what we hold and keep streaming from the same reader.
      return {
        kind: 'passthrough',
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.enqueue(value);
          },
          async pull(controller) {
            try {
              const next = await reader.read();
              if (next.done) {
                controller.close();
                return;
              }
              if (next.value) controller.enqueue(next.value);
            } catch (error) {
              controller.error(error);
            }
          },
          cancel(reason) {
            reader.cancel(reason).catch(() => undefined);
          },
        }),
      };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: 'buffered', bytes: merged };
}

/**
 * Reason phrases must stay printable ASCII, and a hostile upstream must not be
 * able to echo its credential through `statusText` on the way to the client.
 */
export function clientStatusText(
  statusText: string,
  secrets: Array<string | null | undefined>,
): string {
  const redacted = redactSecrets(statusText ?? '', secrets);
  // eslint-disable-next-line no-control-regex
  return redacted.replace(/[^\t\x20-\x7e\x80-\xff]/g, ' ').trim();
}

/**
 * Defence in depth: scrub credentials out of forwarded response header values so
 * an upstream that reflects its key in a header cannot hand it to the client.
 */
export function redactHeaderValues(
  headers: Headers,
  secrets: Array<string | null | undefined>,
): void {
  for (const [name, value] of Array.from(headers.entries())) {
    const redacted = redactSecrets(value, secrets);
    if (redacted !== value) headers.set(name, redacted);
  }
}

/**
 * Longest single SSE line the rewriter holds before giving up on rewriting it.
 *
 * Exported so the bounded-buffer guarantee is testable against the real bound rather
 * than a copy of the number.
 */
export const MAX_SSE_LINE_BYTES = 1_000_000;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const LINE_FEED_BYTES = new Uint8Array([LINE_FEED]);
const CARRIAGE_RETURN_BYTES = new Uint8Array([CARRIAGE_RETURN]);
const CRLF_BYTES = new Uint8Array([CARRIAGE_RETURN, LINE_FEED]);

/** A byte-exact SSE line rewriter for the routed path. */
export interface SseModelRewriter {
  /** Feed one upstream chunk; returns the bytes that may be sent now. */
  push(chunk: Uint8Array): Uint8Array[];
  /** Emit the trailing line that never got a terminator. */
  flush(): Uint8Array[];
}

/**
 * C-ROUTE-RELAY: rewrite the model name of every SSE `data:` line, byte-safely.
 *
 * Lines are buffered until their terminator arrives, so a JSON payload split across two
 * chunks is still rewritten as a whole. A line is only ever replaced when it decodes
 * as UTF-8 *and* parses as a JSON object carrying a model field; every other line -
 * comments, `event:`/`id:` fields, `[DONE]`, invalid UTF-8, unparseable JSON, a line
 * longer than the budget - is emitted exactly as received, because leaking the
 * upstream model name is always better than corrupting the client's stream.
 *
 * Both line terminators defined by the SSE grammar end a line: `\n`, `\r\n` and a
 * bare `\r`. A CR-only stream is legal, and treating it as one endless line would
 * hold the whole answer back until the connection closed. For the same reason the
 * pending buffer is bounded: a body that never terminates a line (an HTML error page
 * served with `stream: true`, a hostile upstream) is forwarded verbatim once it grows
 * past {@link MAX_SSE_LINE_BYTES} instead of being accumulated in memory.
 *
 * @param publicModelId the model name the client must see.
 * @param onDataLine called with the payload of every `data:` line (rewritten first),
 *   so the caller can accumulate usage without parsing the stream twice.
 */
export function createSseModelRewriter(
  publicModelId: string,
  onDataLine: (payload: string) => void,
): SseModelRewriter {
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  // Set once a line has outgrown the budget: the head of that line is already on the
  // wire, so the rest of it must be forwarded verbatim rather than parsed in fragments.
  let lineAbandoned = false;
  const encoder = new TextEncoder();

  const takePending = (segment: Uint8Array | null): Uint8Array => {
    const parts = segment === null ? pending : [...pending, segment];
    const total = pendingBytes + (segment?.byteLength ?? 0);
    pending = [];
    pendingBytes = 0;
    const line = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      line.set(part, offset);
      offset += part.byteLength;
    }
    return line;
  };

  /** Hand the buffered bytes over untouched and keep accepting new input. */
  const drainPending = (output: Uint8Array[]): void => {
    for (const part of pending) output.push(part);
    pending = [];
    pendingBytes = 0;
  };

  const rewriteLine = (line: Uint8Array): Uint8Array => {
    if (line.byteLength === 0 || line.byteLength > MAX_SSE_LINE_BYTES) return line;
    let text: string;
    try {
      // Fatal: a line that is not valid UTF-8 must be forwarded untouched rather than
      // re-encoded with replacement characters.
      text = new TextDecoder('utf-8', { fatal: true }).decode(line);
    } catch {
      return line;
    }
    if (!text.startsWith('data')) return line;
    const rewritten = rewriteModelInSseLine(text, publicModelId);
    const emitted = rewritten ?? text;
    onDataLine(emitted.slice(emitted.indexOf(':') + 1).trim());
    return rewritten === null ? line : encoder.encode(rewritten);
  };

  return {
    push(chunk: Uint8Array): Uint8Array[] {
      const output: Uint8Array[] = [];
      let offset = 0;
      for (let index = 0; index < chunk.byteLength; index += 1) {
        const byte = chunk[index];
        if (byte !== LINE_FEED && byte !== CARRIAGE_RETURN) continue;
        const segment = chunk.subarray(offset, index);
        if (lineAbandoned) {
          // The head of this line already left verbatim; forward the tail the same way.
          if (segment.byteLength > 0) {
            const tail = segment.slice();
            pending.push(tail);
            pendingBytes += tail.byteLength;
          }
          drainPending(output);
          lineAbandoned = false;
        } else {
          output.push(rewriteLine(takePending(segment)));
        }
        // Keep the terminator byte-identical: CRLF stays two bytes, never doubled.
        const isCrLf = byte === CARRIAGE_RETURN && chunk[index + 1] === LINE_FEED;
        if (isCrLf) {
          output.push(CRLF_BYTES);
          index += 1;
        } else {
          output.push(byte === CARRIAGE_RETURN ? CARRIAGE_RETURN_BYTES : LINE_FEED_BYTES);
        }
        offset = index + 1;
      }
      if (offset < chunk.byteLength) {
        const rest = chunk.subarray(offset).slice();
        pending.push(rest);
        pendingBytes += rest.byteLength;
        if (pendingBytes > MAX_SSE_LINE_BYTES) {
          // Bounded buffer: give up on this line and let its bytes flow.
          drainPending(output);
          lineAbandoned = true;
        }
      }
      return output;
    },
    flush(): Uint8Array[] {
      if (pendingBytes === 0) return [];
      if (lineAbandoned) {
        const output: Uint8Array[] = [];
        drainPending(output);
        lineAbandoned = false;
        return output;
      }
      return [rewriteLine(takePending(null))];
    },
  };
}

/* ================================================================== *
 * The outbound HTTP call itself: its abort budget and how a transport
 * failure is described back to the client.
 * ================================================================== */

/**
 * Abort signal for one upstream call: the relay timeout, plus the client's own signal
 * so a disconnect stops the upstream request instead of leaving it running.
 */
export function buildSignal(request: Request): AbortSignal | undefined {
  const timeoutMs = getRelayTimeoutMs();
  const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
  if (request.signal) signals.push(request.signal);
  const anySignal = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof anySignal === 'function') return anySignal(signals);
  return signals[0];
}

/** Describe a failed `fetch`: 504 for a timeout, 502 for anything else. */
export function describeFetchError(error: unknown): {
  status: number;
  message: string;
  type: string;
} {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (name === 'TimeoutError' || name === 'AbortError' || /timed? ?out|aborted/i.test(message)) {
    return { status: 504, message: 'upstream request timed out', type: 'timeout_error' };
  }
  return { status: 502, message: `upstream request failed: ${message}`, type: 'api_error' };
}
