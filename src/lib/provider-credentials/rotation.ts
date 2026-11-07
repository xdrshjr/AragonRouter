import { EncryptionError } from '@/lib/crypto';
import { EgressError } from '@/lib/egress/types';
import { getAttemptHeadersTimeoutMs } from '@/lib/env';
import type { Protocol } from '@/lib/types';
import {
  bufferErrorBody,
  cancelUpstreamBody,
  describeFetchError,
  isRelayableStatus,
  redactPreview,
  redactSecrets,
} from '@/lib/upstream';
import {
  LAST_ERROR_MAX,
  classifyCredentialStatus,
  needsBodySniff,
  recordCredentialOutcome,
  type CredentialOutcomeKind,
  type CredentialVerdict,
} from './health';
import { noteAttempt } from './rate-window';
import { openCredential } from './repository';
import { describeEmptyPool, readPoolSettings, selectCredentialOrder } from './selection';

/** A provider as the relay sees it: addressing only, never a secret. */
export interface PoolProvider {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
}

/** Upstream calls one client request may still make; shared by all its targets. */
export interface AttemptBudget {
  remaining: number;
  /**
   * How many upstream calls this request has already made, across every target.
   *
   * C-EGRESS needs it to pick the egress node: `outcome.upstreamCalls` resets per target, so
   * using it would make the second route target start again at node 0.
   */
  calls?: number;
}

/**
 * What one upstream call needs besides its key.
 *
 * `callIndex` is the index of the egress attempt (key x node rotation); `extraSignal` is the
 * per-attempt header deadline the pool adds.
 */
export interface PoolSendContext {
  callIndex: number;
  extraSignal?: AbortSignal;
}

export interface PoolFailure {
  kind: CredentialOutcomeKind | 'no_credential';
  /** Status the client receives if this failure ends the call. */
  status: number;
  type: string;
  /** Already redacted with every key that was tried. */
  message: string;
}

export interface PoolOutcome {
  /** The served answer, or the last failing upstream answer; `null` for transport errors. */
  response: Response | null;
  served: boolean;
  /** The credential that served the call, or the last one tried. */
  credential: { id: string; label: string } | null;
  /** Every key used for this call: all of them must be scrubbed from anything returned. */
  attemptedKeys: string[];
  upstreamCalls: number;
  failure: PoolFailure | null;
  /** Whether another route target could still answer (credential-attributable failures). */
  targetRetryable: boolean;
  aborted: boolean;
}

export type PoolSend = (apiKey: string, context: PoolSendContext) => Promise<Response>;

export interface PoolSendInput {
  provider: PoolProvider;
  budget: AttemptBudget;
  /** Targets still to be tried after this one; the engine keeps one call for each. */
  reserve?: number;
  send: PoolSend;
  clientSignal?: AbortSignal;
  now?: () => number;
  rng?: () => number;
}

/** Combine abort signals, ignoring absent ones. */
export function mergeSignals(
  ...signals: Array<AbortSignal | null | undefined>
): AbortSignal | undefined {
  const present = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (present.length === 0) return undefined;
  if (present.length === 1) return present[0];
  return AbortSignal.any(present);
}

/**
 * Run `send` with a deadline on the *response headers* only.
 *
 * An `AbortController` plus `clearTimeout` (not `AbortSignal.timeout`): the timer must
 * disappear the moment headers arrive, or it would kill a response body that is still
 * streaming.
 */
async function sendWithHeaderTimeout(
  send: PoolSend,
  apiKey: string,
  context: PoolSendContext,
  headersMs: number | null,
): Promise<Response> {
  if (headersMs === null) return send(apiKey, context);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('response headers timed out', 'TimeoutError'));
  }, headersMs);
  try {
    return await send(apiKey, { ...context, extraSignal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface Sniffed {
  response: Response;
  text: string;
}

/**
 * Read a small error body so it can be classified, then hand back an equivalent
 * `Response`. A body that could not be read completely is replaced by an *empty* one:
 * the relay then answers with its synthetic error instead of forwarding bytes that
 * may have cut a key in half.
 */
async function sniffErrorBody(response: Response, secrets: string[]): Promise<Sniffed> {
  if (!response.body) return { response, text: '' };
  const buffered = await bufferErrorBody(response.body, (value) => redactSecrets(value, secrets));
  const body = buffered.complete ? buffered.text : null;
  const rebuilt = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  return { response: rebuilt, text: buffered.complete ? buffered.text : '' };
}

function describeUpstreamStatus(status: number, text: string, apiKey: string): string {
  const fallback = `upstream responded ${status}`;
  return text ? redactPreview(text, [apiKey], LAST_ERROR_MAX, fallback) : fallback;
}

/** Book an outcome; bookkeeping trouble must never fail the client's request. */
function bookOutcome(
  credentialId: string,
  verdict: CredentialVerdict,
  apiKey: string,
  latencyMs: number,
): void {
  try {
    recordCredentialOutcome({
      credentialId,
      verdict,
      source: 'traffic',
      latencyMs,
      secrets: [apiKey],
    });
  } catch (error) {
    console.error('[pool] unable to record the credential outcome:', error);
  }
}

const RETRYABLE_AT_TARGET: ReadonlySet<string> = new Set([
  'rate_limited',
  'error',
  'invalid',
  'exhausted',
  'model_denied',
  'no_credential',
]);

function emptyOutcome(): PoolOutcome {
  return {
    response: null,
    served: false,
    credential: null,
    attemptedKeys: [],
    upstreamCalls: 0,
    failure: null,
    targetRetryable: false,
    aborted: false,
  };
}

/** One attempt's result, before the loop decides whether to continue. */
interface AttemptResult {
  verdict: CredentialVerdict;
  response: Response | null;
  failure: PoolFailure | null;
  /**
   * False when the failure was not the key's: an egress tunnel that could not be built
   * (`EgressError`). Booking it would blame a perfectly good credential for a dead node.
   */
  bookKey?: boolean;
}

/**
 * The client-visible text of an egress failure: fixed wording plus the provider id, which the
 * caller already knows. No node address, no host name - nothing that maps the egress topology.
 */
function describeEgressFailure(provider: PoolProvider): string {
  return `no healthy egress node for provider "${provider.id}"`;
}

async function attemptWithKey(
  input: PoolSendInput,
  apiKey: string,
  context: PoolSendContext,
  headersMs: number | null,
): Promise<AttemptResult> {
  let response: Response;
  try {
    response = await sendWithHeaderTimeout(input.send, apiKey, context, headersMs);
  } catch (error) {
    if (input.clientSignal?.aborted) {
      const verdict: CredentialVerdict = { kind: 'aborted', status: null, message: null };
      return { verdict, response: null, failure: null };
    }
    if (error instanceof EgressError) {
      // The tunnel failed, not the key: report an unavailable egress and book nothing, so
      // `provider_credentials.consecutive_failures` stays untouched (AC-7).
      //
      // The client gets a stable sentence, never `error.message`: a socket error reads
      // `connect ECONNREFUSED <node ip>:<port>`, and the answer leaves this gateway to
      // whoever holds the `ar-` Key. `nodes/state.ts` already stored the detail on the row.
      const message = redactSecrets(describeEgressFailure(input.provider), [apiKey]);
      return {
        verdict: { kind: 'error', status: 503, message },
        response: null,
        failure: { kind: 'error', status: 503, type: 'api_error', message },
        bookKey: false,
      };
    }
    const described = describeFetchError(error);
    const message = redactSecrets(described.message, [apiKey]);
    return {
      verdict: { kind: 'error', status: described.status, message },
      response: null,
      failure: { kind: 'error', status: described.status, type: described.type, message },
    };
  }
  if (!isRelayableStatus(response.status)) {
    await cancelUpstreamBody(response.body);
    const message = `upstream returned HTTP status ${response.status}, which cannot be relayed`;
    return {
      verdict: { kind: 'error', status: response.status, message },
      response: null,
      failure: { kind: 'error', status: 502, type: 'api_error', message },
    };
  }
  let answer = response;
  let text = '';
  if (needsBodySniff(response.status, response.headers.get('content-type'))) {
    ({ response: answer, text } = await sniffErrorBody(response, [apiKey]));
  }
  const verdict = classifyCredentialStatus({
    status: answer.status,
    bodyText: text,
    retryAfter: answer.headers.get('retry-after'),
    now: Date.now(),
  });
  if (verdict.kind === 'ok') return { verdict, response: answer, failure: null };
  verdict.message = describeUpstreamStatus(answer.status, text, apiKey);
  const failure: PoolFailure = {
    kind: verdict.kind,
    status: answer.status,
    type: 'api_error',
    message: `upstream responded ${answer.status}`,
  };
  return { verdict, response: answer, failure };
}

/** Number of upstream calls this target may spend (keeps one for each later target). */
function attemptAllowance(
  input: PoolSendInput,
  keyMaxAttempts: number,
  candidates: number,
): number {
  const reserved = Math.max(0, input.reserve ?? 0);
  const available = Math.max(1, input.budget.remaining - reserved);
  return Math.min(keyMaxAttempts, candidates, available);
}

function openOrSkip(id: string, outcome: PoolOutcome): ReturnType<typeof openCredential> {
  try {
    return openCredential(id);
  } catch (error) {
    if (!(error instanceof EncryptionError)) throw error;
    bookOutcome(
      id,
      { kind: 'error', status: null, message: 'stored key cannot be decrypted; re-save it' },
      '',
      0,
    );
    outcome.failure = {
      kind: 'error',
      status: 503,
      type: 'api_error',
      message: 'a stored key cannot be decrypted',
    };
    return null;
  }
}

/**
 * Send one request through a provider's credential pool.
 *
 * Tries credentials in selection order until one answers with a relayable success, a
 * response that blames the request (not the key) arrives, the per-target allowance is
 * spent, or the client goes away. Only the time *before response headers* is retried:
 * once a body starts streaming back, that credential owns the response.
 */
export async function sendWithCredentialPool(input: PoolSendInput): Promise<PoolOutcome> {
  const now = input.now ?? Date.now;
  const outcome = emptyOutcome();
  const order = selectCredentialOrder(input.provider.id, now(), input.rng);
  const settings = readPoolSettings(input.provider.id);
  const limit = attemptAllowance(input, settings?.keyMaxAttempts ?? 1, order.length);
  const headersMs = getAttemptHeadersTimeoutMs();
  let tried = 0;

  for (let index = 0; index < order.length; index += 1) {
    if (tried >= limit || input.budget.remaining <= 0) break;
    const stub = order[index] as (typeof order)[number];
    const opened = openOrSkip(stub.id, outcome);
    if (!opened) continue;
    if (typeof stub.rpmLimit === 'number') noteAttempt(stub.id, now());
    const isLast = tried === limit - 1 || input.budget.remaining === 1;
    tried += 1;
    input.budget.remaining -= 1;
    outcome.upstreamCalls += 1;
    outcome.attemptedKeys.push(opened.apiKey);
    outcome.credential = { id: opened.id, label: opened.label };
    // The call index advances for every real upstream call, whatever key and target make
    // it, so the next attempt leaves from the next egress node.
    const callIndex = input.budget.calls ?? 0;
    input.budget.calls = callIndex + 1;
    const startedAt = now();
    const result = await attemptWithKey(
      input,
      opened.apiKey,
      { callIndex },
      isLast ? null : headersMs,
    );
    const kind = result.verdict.kind;
    if (kind === 'aborted') return { ...outcome, aborted: true };
    // `request` blames the call, `model_denied` blames the key x model pairing: neither
    // is evidence about the key itself, so neither is booked.
    if (kind !== 'request' && kind !== 'model_denied' && result.bookKey !== false) {
      bookOutcome(opened.id, result.verdict, opened.apiKey, now() - startedAt);
    }
    if (kind === 'ok') {
      return { ...outcome, response: result.response, served: true, failure: null };
    }
    if (kind === 'request') {
      return { ...outcome, response: result.response, failure: result.failure };
    }
    await cancelUpstreamBody(outcome.response?.body ?? null);
    // On `model_denied` the next key may hold the permission, so carry on; if none does,
    // the last (already redacted) upstream answer is what the client sees.
    outcome.response = result.response;
    outcome.failure = result.failure;
  }

  if (outcome.upstreamCalls === 0 && !outcome.failure) {
    const expired = order.length === 0 && describeEmptyPool(input.provider.id, now()) === 'expired';
    outcome.failure = {
      kind: 'no_credential',
      status: 503,
      type: 'api_error',
      message:
        `provider "${input.provider.name}" has no usable credential` +
        (expired ? ' (all credentials expired)' : ''),
    };
  }
  const kind = outcome.failure?.kind ?? 'no_credential';
  outcome.targetRetryable = RETRYABLE_AT_TARGET.has(kind);
  return outcome;
}
