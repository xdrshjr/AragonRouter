/**
 * The orchestrator of the media plane: the only place the "provider x credential x node"
 * loop is written (spec §5.1 iron rule 2, §5.9).
 *
 *   runAttempts  - walks the candidate upstreams and owns the global stop conditions
 *   tryProvider  - resolves one upstream's egress plan and walks its credential pool
 *   tryCredential - makes ONE upstream call, classifies it and books the credential
 *
 * Three rules keep paid calls safe:
 *  - every call runs under its own `AbortSignal.any([caller, timeout])`, and reading the
 *    body happens inside it (RV-3: the direct path of `upstreamFetch` sets no timeout, so
 *    an upstream that sends headers and then stalls would otherwise hold the slot forever);
 *  - a paid POST that may already have reached the upstream is never retried on another key,
 *    another node or another upstream (the classifier answers `submission_unknown`, RV-4;
 *    an egress failure after the request was written is the same case, RW-2). The one
 *    exception is a failure that proves nothing was written (`networkPhaseOf` -> `not_sent`);
 *    that one earns the next node, because no upstream can have billed it;
 *  - an egress failure is never the credential's fault and books nothing against it.
 */

import { randomUUID } from 'node:crypto';
import { EncryptionError } from '@/lib/crypto';
import { getMediaMaxProviderAttempts } from '@/lib/env';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError, EgressEngineError } from '@/lib/egress/types';
import type { EgressAttempt, EgressPlan } from '@/lib/egress/types';
import { noteAttempt } from '@/lib/provider-credentials/rate-window';
import type { CredentialStub } from '@/lib/provider-credentials/selection';
import { joinUpstreamUrl, redactPreview } from '@/lib/upstream';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
} from '../adapters/types';
import { classifyCapabilityOutcome } from '../classify';
import { bookCapabilityOutcome } from '../credentials/booking';
import { getCredential, openCapabilityCredential } from '../credentials/repository';
import { selectCapabilityCredentialOrder } from '../credentials/selection';
import { AdapterContractError, CapabilityNotFoundError, CapabilityRequestError } from '../errors';
import { parseProviderParams } from '../providers/repository';
import type { CapabilityProviderRow, RetryKind } from '../types';

/** Largest upstream body the orchestrator buffers (a base64 TTS answer is far smaller). */
const MAX_BUFFERED_BODY_BYTES = 64 * 1024 * 1024;
/** How much of a body the classifier looks at. */
const BODY_PEEK_BYTES = 8 * 1024;
const ERROR_MESSAGE_MAX = 300;

/** What a call needs to know about the wire format of its upstream. */
export interface AttemptCall<Output> {
  build(ctx: AdapterContext): BuiltRequest;
  /** Required unless the run is a `stream` run. Throws `AdapterContractError`. */
  interpret?(res: AdapterResponse, ctx: AdapterContext): Output;
}

export interface RunAttemptsInput<Output> {
  /** Upstreams that can serve the request, in failover (`position`) order. */
  candidates: readonly CapabilityProviderRow[];
  /** Binds an upstream to its adapter: the orchestrator never looks at presets. */
  call: (provider: CapabilityProviderRow) => AttemptCall<Output>;
  /** GET-style calls may be retried after an uncertain failure; paid POSTs may not. */
  idempotent: boolean;
  signal?: AbortSignal;
  /** Live test: use exactly this credential, even if it is disabled or expired. */
  pinnedCredentialId?: string;
  /**
   * Polling: try the credential that submitted the task first, even if it has since been
   * disabled (disabling means "no new work", not "abandon what is already paid for"), then
   * the rest of the pool in the usual order.
   */
  preferredCredentialId?: string;
  /** The call asks about an existing task: a 404 means "not under this key", try the next. */
  pollsTask?: boolean;
  /** Hand back the open `Response` of a 2xx instead of buffering it (TTS streaming). */
  stream?: boolean;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface AttemptCounters {
  providerAttempts: number;
  credentialAttempts: number;
  nodeAttempts: number;
}

export interface AttemptSuccess<Output> extends AttemptCounters {
  /** `null` in stream mode. */
  output: Output | null;
  /** The open response in stream mode; its timeout signal stays armed. */
  response: Response | null;
  provider: CapabilityProviderRow;
  credentialId: string;
  status: number;
  latencyMs: number;
  /** Node that carried the winning call; `null` for a direct call. */
  egress: { airportId: string | null; nodeId: string | null; nodeName: string | null } | null;
}

/** Mutable bookkeeping of one run. */
interface RunState extends AttemptCounters {
  lastFailure: CapabilityRequestError | EgressError | null;
}

interface RunContext<Output> {
  input: RunAttemptsInput<Output>;
  state: RunState;
  now: () => number;
}

type Next = 'stop' | 'credential' | 'provider';

/** Who has to act next, per classifier verdict. A node retry rides on the next credential. */
const NEXT_BY_RETRY: Readonly<Record<RetryKind, Next>> = {
  none: 'stop',
  credential: 'credential',
  provider: 'provider',
  node: 'credential',
};

type CredentialStep<Output> =
  | { done: true; success: AttemptSuccess<Output> }
  | { done: false; failure: CapabilityRequestError | EgressError; next: Next };

/** Network error codes that prove the request never left this machine. */
const NOT_SENT_CODES: ReadonlySet<string> = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  // undici's own connect timeout: the socket never opened, so nothing was written.
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Syscalls that can only fail while the connection is still being established.
 *
 * `read` and `write` are deliberately absent: a timeout there means the request may well have
 * been accepted and billed, which is exactly the case that has to stay `maybe_sent`.
 */
const NOT_SENT_SYSCALLS: ReadonlySet<string> = new Set(['connect', 'lookup', 'getaddrinfo']);

/** How deep the cause chain is followed: undici nests `TypeError -> AggregateError -> syscall`. */
const CAUSE_DEPTH_LIMIT = 4;

/** One address's failure, as far as the delivery verdict cares about it. */
interface FailureLink {
  code?: string;
  syscall?: string;
}

function linkOf(value: unknown): FailureLink {
  if (typeof value !== 'object' || value === null) return {};
  const { code, syscall } = value as { code?: unknown; syscall?: unknown };
  return {
    code: typeof code === 'string' ? code : undefined,
    syscall: typeof syscall === 'string' ? syscall : undefined,
  };
}

/**
 * Every address the machine tried, not just the first code it found.
 *
 * Happy-eyeballs reports one `errors[]` entry per address and the aggregate only claims "none
 * of them connected", so the outer code (`ETIMEDOUT`) says nothing about *when* the call died:
 * the interesting link is the child carrying `syscall: 'connect'`.
 */
function failureLinksOf(error: unknown): FailureLink[] {
  const links: FailureLink[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < CAUSE_DEPTH_LIMIT && current; depth += 1) {
    links.push(linkOf(current));
    const aggregated = (current as { errors?: unknown }).errors;
    if (Array.isArray(aggregated)) for (const entry of aggregated) links.push(linkOf(entry));
    current = (current as { cause?: unknown }).cause;
  }
  return links;
}

/** True for a handshake failure: the TLS layer refused before any HTTP byte was sent. */
function isTlsFailure(code: string | undefined): boolean {
  return code !== undefined && /^(ERR_SSL|ERR_TLS|CERT_|UNABLE_TO_VERIFY|DEPTH_ZERO)/.test(code);
}

/** Does this one address prove the request never left? See `networkPhaseOf`. */
function isProvablyNotSent(link: FailureLink): boolean {
  if (link.syscall !== undefined && NOT_SENT_SYSCALLS.has(link.syscall)) return true;
  return link.code !== undefined && (NOT_SENT_CODES.has(link.code) || isTlsFailure(link.code));
}

/**
 * Was the request provably not delivered? Only then may a paid call be repeated; a timeout
 * or a reset after the request left is "maybe sent" and must be treated as spent.
 *
 * The `syscall` is what separates the two: `connect ETIMEDOUT` (the address never answered the
 * handshake, so not one request byte exists - safe to repeat) versus a bare `ETIMEDOUT` raised
 * after the write (the upstream may be working on it). Reading only `code` used to swallow the
 * first case as "maybe sent", which turned a 250 ms happy-eyeballs cut-off on a slow CDN
 * address into a permanently failed paid submission that nobody could retry.
 */
export function networkPhaseOf(error: unknown): 'not_sent' | 'maybe_sent' {
  return failureLinksOf(error).some(isProvablyNotSent) ? 'not_sent' : 'maybe_sent';
}

/** The per-call signal: caller disconnect OR the upstream's own timeout, whichever is first. */
export function attemptSignal(caller: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return caller ? AbortSignal.any([caller, timeout]) : timeout;
}

/**
 * Read a body up to `limit` bytes inside the call's signal; an oversize body is a failure.
 *
 * The signal is watched here, not left to the transport: the egress dialer drops its abort
 * listener once the headers are in, so a node that trickles bytes under its idle timeout
 * would otherwise keep the call (and the caller's in-flight slot) alive past its deadline.
 */
async function readBodyText(res: Response, limit: number, signal?: AbortSignal): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const stop = (): void => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener('abort', stop, { once: true });
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        await reader.cancel();
        throw new CapabilityRequestError('invalid_provider_response', 'upstream body too large');
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  // A cancelled read ends like a finished one; what was read is not the whole answer.
  if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError');
  return text + decoder.decode();
}

function buildUrl(provider: CapabilityProviderRow, request: BuiltRequest): string {
  const url = joinUpstreamUrl(provider.base_url, request.path);
  if (!request.query || Object.keys(request.query).length === 0) return url;
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query)) query.set(name, String(value));
  return `${url}?${query.toString()}`;
}

function summarise(message: string, secret: string): string {
  return redactPreview(message, [secret], ERROR_MESSAGE_MAX, 'upstream error');
}

function messageOf(value: unknown): string {
  return value instanceof Error ? value.message : typeof value === 'string' ? value : '';
}

/**
 * The most specific sentence an unknown transport error can offer.
 *
 * undici's own message is always `fetch failed`; the address, the syscall and the errno live one
 * level down, and happy-eyeballs keeps one of them per address inside `errors[]`. Writing that
 * down is what turns the next such incident into a five-minute log read instead of a probe
 * session on the host (the failure that produced `submission_unknown` left exactly this hole).
 */
function describeTransportError(error: unknown): string {
  const trail: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < CAUSE_DEPTH_LIMIT && current; depth += 1) {
    const aggregated = (current as { errors?: unknown }).errors;
    if (Array.isArray(aggregated)) {
      for (const entry of aggregated) {
        const sub = messageOf(entry);
        if (sub) trail.push(sub);
      }
      break;
    }
    const message = messageOf(current);
    if (message && !trail.includes(message)) trail.push(message);
    current = (current as { cause?: unknown }).cause;
  }
  if (trail.length === 0) return messageOf(error) || 'the upstream call failed';
  const [head = 'the upstream call failed', ...rest] = trail;
  return rest.length === 0 ? head : `${head}: ${rest.join(' | ')}`;
}

/** Distinct failures: the credential is dead, the egress is dead, the caller left. */
function abortedFailure(counters: AttemptCounters): CapabilityRequestError {
  return new CapabilityRequestError('aborted', 'the client closed the request', {
    attempts: counters.credentialAttempts,
  });
}

interface SendResult {
  response: Response;
  attempt: EgressAttempt;
  nodeAttempts: number;
}

async function sendOnce<Output>(
  ctx: RunContext<Output>,
  target: { provider: CapabilityProviderRow; plan: EgressPlan; callIndex: number },
  request: { url: string; init: RequestInit; signal: AbortSignal },
): Promise<SendResult> {
  return sendThroughPlan({
    plan: target.plan,
    callIndex: target.callIndex,
    now: ctx.now,
    // A paid call written to a node and then cut off may already be running upstream: the
    // egress layer must not send it again through the next node (RW-2).
    retryAfterSend: ctx.input.idempotent,
    sendOnce: (attempt) =>
      upstreamFetch(request.url, request.init, {
        egress: attempt,
        signal: request.signal,
        timeoutMs: target.provider.timeout_ms,
        fetchImpl: ctx.input.fetchImpl,
      }),
  });
}

function egressOf(attempt: EgressAttempt): AttemptSuccess<unknown>['egress'] {
  if (attempt.kind !== 'node') return null;
  return {
    airportId: attempt.node.airportId ?? null,
    nodeId: attempt.node.id,
    nodeName: attempt.node.name,
  };
}

interface CallTarget {
  provider: CapabilityProviderRow;
  plan: EgressPlan;
  credentialId: string;
}

/**
 * Decrypt a credential, or book it as unusable.
 *
 * An undecryptable credential is that credential's fault (a rotated encryption key, a
 * corrupt row) and one deleted mid-call is gone: both are booked and the next one gets its
 * turn. Anything else (a database error, a missing master key) is not the credential's doing
 * and is not booked against it.
 */
function openSecretOrFail<Output>(
  ctx: RunContext<Output>,
  credentialId: string,
): { secret: string } | CredentialStep<Output> {
  try {
    return { secret: openCapabilityCredential(credentialId) };
  } catch (error) {
    if (!(error instanceof EncryptionError || error instanceof CapabilityNotFoundError)) throw error;
    console.warn(`[media] credential ${credentialId} cannot be opened: ${error.message}`);
    bookCapabilityOutcome({
      credentialId,
      verdict: {
        kind: 'error',
        status: null,
        message: 'the stored credential cannot be decrypted',
      },
      source: 'traffic',
      now: ctx.now(),
    });
    return {
      done: false,
      next: 'credential',
      failure: new CapabilityRequestError('invalid_credentials', 'credential unusable'),
    };
  }
}

/** One upstream call with one credential: send, read, classify, book. */
async function tryCredential<Output>(
  ctx: RunContext<Output>,
  target: CallTarget,
): Promise<CredentialStep<Output>> {
  const { provider, credentialId } = target;
  const opened = openSecretOrFail(ctx, credentialId);
  if (!('secret' in opened)) return opened;
  const { secret } = opened;
  const adapterCall = ctx.input.call(provider);
  const adapterCtx: AdapterContext = {
    now: ctx.now(),
    secret,
    params: parseProviderParams(provider),
    connectId: randomUUID(),
  };
  const request = adapterCall.build(adapterCtx);
  const init: RequestInit = {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: 'manual',
  };
  const startedAt = ctx.now();
  ctx.state.credentialAttempts += 1;
  const signal = attemptSignal(ctx.input.signal, provider.timeout_ms);
  try {
    const sent = await sendOnce(
      ctx,
      { provider, plan: target.plan, callIndex: ctx.state.credentialAttempts - 1 },
      { url: buildUrl(provider, request), init, signal },
    );
    ctx.state.nodeAttempts += sent.nodeAttempts;
    noteAttempt(credentialId, ctx.now());
    return await settleResponse(ctx, { target, adapterCall, adapterCtx, sent, startedAt, signal });
  } catch (error) {
    return failedCall(ctx, { target, error, secret });
  }
}

interface Settlement<Output> {
  target: CallTarget;
  adapterCall: AttemptCall<Output>;
  adapterCtx: AdapterContext;
  sent: SendResult;
  startedAt: number;
  /** The call's own signal (caller disconnect or the upstream timeout). */
  signal: AbortSignal;
}

/** Read the answer, classify it, book the credential and turn a 2xx into a success. */
async function settleResponse<Output>(
  ctx: RunContext<Output>,
  settlement: Settlement<Output>,
): Promise<CredentialStep<Output>> {
  const { target, adapterCall, adapterCtx, sent, startedAt, signal } = settlement;
  const { response } = sent;
  const isStream = ctx.input.stream === true && response.status >= 200 && response.status < 300;
  const text = isStream ? '' : await readBodyText(response, MAX_BUFFERED_BODY_BYTES, signal);
  const latencyMs = ctx.now() - startedAt;
  const verdict = classifyCapabilityOutcome({
    presetId: target.provider.preset,
    status: response.status,
    bodyPeek: text.slice(0, BODY_PEEK_BYTES),
    retryAfter: response.headers.get('retry-after'),
    networkPhase: 'none',
    idempotent: ctx.input.idempotent,
    pollsTask: ctx.input.pollsTask,
    now: ctx.now(),
  });
  bookCapabilityOutcome({
    credentialId: target.credentialId,
    verdict: verdict.verdict,
    source: 'traffic',
    now: ctx.now(),
    // The verdict message quotes the upstream body, and an upstream may echo the key back.
    secrets: [adapterCtx.secret],
  });
  if (verdict.failure !== null) {
    const failure = new CapabilityRequestError(
      verdict.failure,
      summarise(verdict.message, adapterCtx.secret),
      {
        upstreamStatus: response.status,
        retryAfterMs: verdict.retryAfterMs,
        attempts: ctx.state.credentialAttempts,
        providerId: target.provider.id,
        credentialId: target.credentialId,
      },
    );
    return { done: false, failure, next: NEXT_BY_RETRY[verdict.retry] };
  }
  const base = {
    providerAttempts: ctx.state.providerAttempts,
    credentialAttempts: ctx.state.credentialAttempts,
    nodeAttempts: ctx.state.nodeAttempts,
    provider: target.provider,
    credentialId: target.credentialId,
    status: response.status,
    latencyMs,
    egress: egressOf(sent.attempt),
  };
  if (isStream) return { done: true, success: { ...base, output: null, response } };
  const output = interpretOrFail(adapterCall, adapterCtx, response, text);
  if (output instanceof CapabilityRequestError) {
    return { done: false, failure: output, next: 'stop' };
  }
  return { done: true, success: { ...base, output: output.value, response: null } };
}

function interpretOrFail<Output>(
  call: AttemptCall<Output>,
  adapterCtx: AdapterContext,
  response: Response,
  text: string,
): { value: Output } | CapabilityRequestError {
  if (!call.interpret) throw new Error('a buffered run needs an interpret function');
  const headers = Object.fromEntries(response.headers.entries());
  try {
    return { value: call.interpret({ status: response.status, headers, body: text }, adapterCtx) };
  } catch (error) {
    if (!(error instanceof AdapterContractError)) throw error;
    return new CapabilityRequestError(
      'invalid_provider_response',
      summarise(error.message, adapterCtx.secret),
    );
  }
}

interface CallFailure {
  target: CallTarget;
  error: unknown;
  secret: string;
}

/**
 * A tunnel failure after the request was written, on a call that must not be repeated.
 *
 * It is not the node's "try the next one" case but the direct path's "maybe sent" one, so it
 * falls through to the same classifier and ends as `submission_unknown` (RW-2).
 */
function canHaveBeenBilled<Output>(ctx: RunContext<Output>, error: EgressError): boolean {
  return error.requestSent && !ctx.input.idempotent;
}

/** A thrown error: the client left, the tunnel failed, or the network failed mid-call. */
function failedCall<Output>(
  ctx: RunContext<Output>,
  failure: CallFailure,
): CredentialStep<Output> {
  const { error, target, secret } = failure;
  if (ctx.input.signal?.aborted) {
    return { done: false, next: 'stop', failure: abortedFailure(ctx.state) };
  }
  if (error instanceof EgressEngineError) throw error;
  if (error instanceof EgressError && !canHaveBeenBilled(ctx, error)) {
    return { done: false, next: 'provider', failure: error };
  }
  if (error instanceof CapabilityRequestError) {
    return { done: false, next: 'stop', failure: error };
  }
  const message = describeTransportError(error);
  const outcome = classifyCapabilityOutcome({
    presetId: target.provider.preset,
    status: 0,
    bodyPeek: '',
    retryAfter: null,
    networkPhase: networkPhaseOf(error),
    // A plan with a second node can still serve this call from another address. Without this
    // the `node` retry was unreachable and a direct call and a dialed call answered the same
    // "cannot connect" with two opposite verdicts.
    hasOtherNodes: target.plan.summary.nodes > 1,
    idempotent: ctx.input.idempotent,
    now: ctx.now(),
  });
  bookCapabilityOutcome({
    credentialId: target.credentialId,
    verdict: outcome.verdict,
    source: 'traffic',
    now: ctx.now(),
    secrets: [secret],
  });
  return {
    done: false,
    next: NEXT_BY_RETRY[outcome.retry],
    failure: new CapabilityRequestError(
      outcome.failure ?? 'upstream_error',
      summarise(message, secret),
      {
        attempts: ctx.state.credentialAttempts,
        providerId: target.provider.id,
        credentialId: target.credentialId,
      },
    ),
  };
}

function credentialIdsFor<Output>(
  ctx: RunContext<Output>,
  provider: CapabilityProviderRow,
): string[] {
  const { pinnedCredentialId, preferredCredentialId } = ctx.input;
  if (pinnedCredentialId) return [pinnedCredentialId];
  const ordered = selectCapabilityCredentialOrder(provider.id, ctx.now()).map(
    (stub: CredentialStub) => stub.id,
  );
  if (!preferredCredentialId || !getCredential(preferredCredentialId)) return ordered;
  return [preferredCredentialId, ...ordered.filter((id) => id !== preferredCredentialId)];
}

type ProviderStep<Output> =
  | { done: true; success: AttemptSuccess<Output> }
  | { done: false; failure: CapabilityRequestError | EgressError; shouldStop: boolean };

/** One upstream: its egress plan, then up to `key_max_attempts` credentials. */
async function tryProvider<Output>(
  ctx: RunContext<Output>,
  provider: CapabilityProviderRow,
): Promise<ProviderStep<Output>> {
  let plan: EgressPlan;
  try {
    plan = resolveEgressPlan({ kind: 'capability', id: provider.id }, ctx.now());
  } catch (error) {
    // An empty airport pool with direct fallback off lands here: the upstream is not at
    // fault, and the call is never silently sent from the server's own address.
    if (error instanceof EgressError) return { done: false, failure: error, shouldStop: false };
    throw error;
  }
  let last: CapabilityRequestError | EgressError =
    new CapabilityRequestError('upstream_misconfigured', 'no credential is available');
  let lastNotMissing: CapabilityRequestError | EgressError | null = null;
  const ids = credentialIdsFor(ctx, provider).slice(0, provider.key_max_attempts);
  for (const credentialId of ids) {
    const step = await tryCredential(ctx, { provider, plan, credentialId });
    if (step.done) return step;
    last = step.failure;
    if (!isTaskMissing(last)) lastNotMissing = last;
    if (step.next === 'stop') return { done: false, failure: last, shouldStop: true };
    if (step.next === 'provider') break;
  }
  // "No such task" is only an answer when every credential gave it: one that was throttled,
  // rejected or unreachable could not tell, so its failure is what the caller must see.
  const failure = isTaskMissing(last) && lastNotMissing ? lastNotMissing : last;
  return { done: false, failure, shouldStop: false };
}

/** A task lookup that came back 404 (only a `pollsTask` run is ever classified this way). */
function isTaskMissing(failure: CapabilityRequestError | EgressError): boolean {
  return failure instanceof CapabilityRequestError && failure.upstreamStatus === 404;
}

/**
 * Serve one logical media call: try each candidate upstream, each with its credentials.
 *
 * @returns the winning call, with counters for the log row.
 * @throws CapabilityRequestError carrying the final classified failure (HTTP mapping in
 *   `failureToHttp`), or `EgressError` when the last thing that failed was the egress plan.
 */
export async function runAttempts<Output>(
  input: RunAttemptsInput<Output>,
): Promise<AttemptSuccess<Output>> {
  const state: RunState = {
    providerAttempts: 0,
    credentialAttempts: 0,
    nodeAttempts: 0,
    lastFailure: null,
  };
  const ctx: RunContext<Output> = { input, state, now: input.now ?? Date.now };
  const limit = input.pinnedCredentialId ? 1 : getMediaMaxProviderAttempts();
  for (const provider of input.candidates.slice(0, limit)) {
    state.providerAttempts += 1;
    const step = await tryProvider(ctx, provider);
    if (step.done) return step.success;
    state.lastFailure = step.failure;
    if (step.shouldStop) break;
  }
  throw (
    state.lastFailure ??
    new CapabilityRequestError('upstream_misconfigured', 'no upstream is available')
  );
}
