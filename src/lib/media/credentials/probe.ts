/**
 * Credential and upstream probes (spec §5.10 layers 1-2, §4.8).
 *
 * A probe answers one question: "does this upstream accept this credential, from where real
 * traffic would leave?". It runs the preset's own recipe against the preset's own endpoint
 * through the upstream's egress plan, so "probe ok" means "a real request would get through
 * the same way". It never echoes an upstream body (the reason is a fixed phrase plus the
 * redacted HTTP status text), never changes `enabled`, and bypasses the readiness gates on
 * purpose (RV-14): the natural set-up flow is "create disabled -> add a key -> test -> enable".
 * Concurrent probes of one credential share a single in-flight promise.
 */

import { randomUUID } from 'node:crypto';
import { EncryptionError } from '@/lib/crypto';
import { queryOne } from '@/lib/db';
import { sendThroughPlan } from '@/lib/egress/attempts';
import { resolveEgressPlan } from '@/lib/egress/binding';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError, isNodeAttempt } from '@/lib/egress/types';
import { getMediaProbeThrottleMs } from '@/lib/env';
import {
  isBadKeyProblem,
  isQuotaOrBillingProblem,
  parseRetryAfterMs,
} from '@/lib/provider-credentials/health';
import type { CredentialVerdict } from '@/lib/provider-credentials/health';
import { joinUpstreamUrl, redactPreview } from '@/lib/upstream';
import { parseSpeechFrames } from '../adapters/ndjson';
import { getSpeechAdapter } from '../adapters/registry';
import type { AdapterContext, BuiltRequest } from '../adapters/types';
import {
  AdapterContractError,
  CapabilityNotFoundError,
  NoCredentialError,
  ProbeThrottledError,
} from '../errors';
import { authHeadersFor, getPreset } from '../presets';
import {
  parseProviderParams,
  requireProvider,
  touchProviderLastTest,
} from '../providers/repository';
import type {
  CapabilityProviderRow,
  HttpProbeRecipe,
  ProbeOutcome,
  ProviderPreset,
} from '../types';
import { bookCapabilityOutcome, recordCapabilityCheck } from './booking';
import { CAPABILITY_SYSTEM_ACTORS, appendCapabilityEvent } from './events';
import { getCredential, openCapabilityCredential, requireCredential } from './repository';
import type { CapabilityCredentialListRow } from './repository';

/**
 * A probe is a cheap check, so it never waits as long as a real generation may: the
 * upstream's own `timeout_ms` (up to 15 minutes for video) is capped here.
 */
export const PROBE_TIMEOUT_CAP_MS = 30_000;
/** How much of an HTTP probe's answer is drained (and thrown away) before it is cancelled. */
const HTTP_BODY_DRAIN_BYTES = 64 * 1024;
/** A one-character synthesis is a few KiB; this bounds a misbehaving upstream. */
const SYNTHESIS_BODY_MAX_BYTES = 4 * 1024 * 1024;
const STATUS_TEXT_MAX = 60;
const NETWORK_DETAIL_MAX = 160;
/** One character, written as an escape because library code carries English strings only. */
const PROBE_SPEECH_TEXT = '好';
const DECRYPT_FAILURE_REASON = 'the stored credential cannot be decrypted; re-save it';

/** What a probe found out; `reason` is a fixed phrase, never upstream content. */
export interface ProbeResult {
  outcome: ProbeOutcome;
  latencyMs: number;
  httpStatus?: number;
  reason?: string;
  egressNodeName?: string;
}

/** Seams and attribution of one probe. */
export interface ProbeOptions {
  now?: number;
  /** Test seam; production uses the global `fetch` (direct egress only). */
  fetchImpl?: typeof fetch;
  /** The admin's cancellation; it also stops a body read in progress. */
  signal?: AbortSignal;
  /** Timeline actor, e.g. `user:<id>`; defaults to `system:probe`. */
  actor?: string;
}

/** Options of an upstream-level probe. */
export interface ProviderProbeOptions extends ProbeOptions {
  /** Test this credential instead of the first serviceable one. */
  credentialId?: string;
}

/** The verdict of one probe before it is booked. */
interface Judgement {
  outcome: ProbeOutcome;
  reason: string;
  httpStatus?: number;
  retryAfterMs?: number | null;
}

interface ProbeRun {
  judgement: Judgement;
  egressNodeName?: string;
}

interface ProbeTarget {
  provider: CapabilityProviderRow;
  preset: ProviderPreset;
  params: Record<string, unknown>;
  secret: string;
  now: number;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
  /** Our own deadline alone: tells "the upstream hung" apart from "the admin cancelled". */
  timeoutSignal: AbortSignal;
  callerSignal?: AbortSignal;
  /** The combined signal every await of the probe, the body read included, runs under. */
  signal: AbortSignal;
}

interface ProbeAnswer {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  egressNodeName?: string;
}

/* ------------------------------------------------------------------ status mapping */

interface StatusRules {
  extraOkStatuses?: readonly number[];
  statusOutcomes?: Readonly<Record<number, ProbeOutcome>>;
}

/** §4.8's generic mapping; a preset overrides single statuses through `statusOutcomes`. */
const GENERIC_STATUS_OUTCOMES: Readonly<Record<number, ProbeOutcome>> = {
  401: 'invalid_credentials',
  403: 'invalid_credentials',
  404: 'unreachable',
  429: 'rate_limited',
};

/** A synthesis answers 402 / 403 for "no balance" / "not enabled": the key itself is fine. */
const SYNTHESIS_STATUS_RULES: StatusRules = {
  statusOutcomes: { 402: 'not_entitled', 403: 'not_entitled' },
};

const OUTCOME_REASONS: Readonly<Record<ProbeOutcome, string>> = {
  ok: 'the upstream accepted the credential',
  invalid_credentials: 'the upstream rejected the credential',
  not_entitled: 'the credential is valid but not entitled to this service',
  rate_limited: 'the upstream is rate limiting this credential',
  unreachable: 'the upstream could not be reached',
  upstream_error: 'the upstream answered with an error',
  unverifiable: 'this credential could not be verified',
};

function classifyStatus(status: number, rules: StatusRules): ProbeOutcome {
  const override = rules.statusOutcomes?.[status];
  if (override !== undefined) return override;
  const isAccepted = (status >= 200 && status < 300) || rules.extraOkStatuses?.includes(status);
  if (isAccepted) return 'ok';
  return GENERIC_STATUS_OUTCOMES[status] ?? 'upstream_error';
}

function describeStatus(outcome: ProbeOutcome, answer: ProbeAnswer, secret: string): string {
  const isMisconfigured = outcome === 'unreachable' && answer.status === 404;
  const phrase = isMisconfigured
    ? 'the endpoint was not found; check the base URL'
    : OUTCOME_REASONS[outcome];
  const text = redactPreview(answer.statusText, [secret], STATUS_TEXT_MAX);
  return `${phrase} (HTTP ${answer.status}${text ? ` ${text}` : ''})`;
}

function judgeStatus(answer: ProbeAnswer, rules: StatusRules, target: ProbeTarget): Judgement {
  const outcome = classifyStatus(answer.status, rules);
  const retryAfter = outcome === 'rate_limited' ? answer.headers['retry-after'] : undefined;
  return {
    outcome,
    httpStatus: answer.status,
    reason: describeStatus(outcome, answer, target.secret),
    retryAfterMs: parseRetryAfterMs(retryAfter, target.now),
  };
}

/* ------------------------------------------------------------------ sending */

function buildProbeUrl(baseUrl: string, request: BuiltRequest): string {
  const url = joinUpstreamUrl(baseUrl, request.path);
  const entries = Object.entries(request.query ?? {});
  if (entries.length === 0) return url;
  const query = new URLSearchParams(entries.map(([name, value]) => [name, String(value)]));
  return `${url}?${query.toString()}`;
}

/**
 * Read at most `maxBytes` of a body, giving up the moment the signal fires. The race is
 * explicit because a body stream is not always tied to the signal that started the request,
 * and a probe must not hang on an upstream that sent its headers and then went silent (RV-3).
 */
async function readBodyWithin(
  response: Response,
  signal: AbortSignal,
  maxBytes: number,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason ?? new Error('the probe was aborted'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const next = await Promise.race([reader.read(), aborted]);
      if (next.done) break;
      chunks.push(next.value);
      total += next.value.byteLength;
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    // Releasing the connection is best effort: the answer is already decided, and a stream
    // that never ends would make an awaited cancel hang as well.
    reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** One request through this upstream's egress plan, with the whole read under the signal. */
async function sendProbeRequest(
  target: ProbeTarget,
  request: BuiltRequest,
  maxBodyBytes: number,
): Promise<ProbeAnswer> {
  const plan = resolveEgressPlan({ kind: 'capability', id: target.provider.id }, target.now);
  const url = buildProbeUrl(target.provider.base_url, request);
  // Never follow a redirect: the credential header would go with it.
  const init: RequestInit = {
    method: request.method,
    headers: request.headers,
    body: request.body,
    redirect: 'manual',
  };
  const sent = await sendThroughPlan({
    plan,
    callIndex: 0,
    sendOnce: (attempt) =>
      upstreamFetch(url, init, {
        egress: attempt,
        signal: target.signal,
        timeoutMs: target.timeoutMs,
        fetchImpl: target.fetchImpl,
      }),
  });
  const headers: Record<string, string> = {};
  sent.response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  return {
    status: sent.response.status,
    statusText: sent.response.statusText,
    headers,
    body: await readBodyWithin(sent.response, target.signal, maxBodyBytes),
    egressNodeName: isNodeAttempt(sent.attempt) ? sent.attempt.node.name : undefined,
  };
}

/* ------------------------------------------------------------------ recipes */

function buildRecipeRequest(target: ProbeTarget, recipe: HttpProbeRecipe): BuiltRequest {
  const headers: Record<string, string> = {
    ...authHeadersFor(target.preset, target.secret, target.params),
    Accept: 'application/json',
  };
  if (recipe.body !== undefined) headers['Content-Type'] = 'application/json';
  return {
    method: recipe.method,
    path: recipe.path,
    query: recipe.query ? { ...recipe.query } : undefined,
    headers,
    body: recipe.body,
  };
}

async function runHttpRecipe(target: ProbeTarget, recipe: HttpProbeRecipe): Promise<ProbeRun> {
  const answer = await sendProbeRequest(
    target,
    buildRecipeRequest(target, recipe),
    HTTP_BODY_DRAIN_BYTES,
  );
  return { judgement: judgeStatus(answer, recipe, target), egressNodeName: answer.egressNodeName };
}

/** Frame-level refusals of a 2xx synthesis answer, most specific first. */
interface FrameFailureRule {
  matches: (message: string) => boolean;
  outcome: ProbeOutcome;
}

const AUTH_FAILURE = /authentication failed|unauthori[sz]ed/i;
const RATE_LIMIT = /rate limit|concurrency|too many requests/i;
const ENTITLEMENT = /permission|denied|not granted|speaker|voice|resource|balance|arrears|quota/i;

const FRAME_FAILURE_RULES: readonly FrameFailureRule[] = [
  {
    matches: (message) => isBadKeyProblem(message) || AUTH_FAILURE.test(message),
    outcome: 'invalid_credentials',
  },
  { matches: (message) => RATE_LIMIT.test(message), outcome: 'rate_limited' },
  {
    matches: (message) => isQuotaOrBillingProblem(message) || ENTITLEMENT.test(message),
    outcome: 'not_entitled',
  },
];

/** The outcome a refusing frame's message points to; the message itself is never kept. */
function classifyFrameFailure(body: string): ProbeOutcome {
  let message = '';
  try {
    message = parseSpeechFrames(body).find((frame) => !frame.isSuccess)?.message ?? '';
  } catch {
    // A body that is not even frames is reported as a plain upstream error below.
  }
  return FRAME_FAILURE_RULES.find((rule) => rule.matches(message))?.outcome ?? 'upstream_error';
}

async function runSynthesisRecipe(target: ProbeTarget): Promise<ProbeRun> {
  const adapter = getSpeechAdapter(target.provider.preset);
  const context: AdapterContext = {
    now: target.now,
    secret: target.secret,
    params: target.params,
    connectId: randomUUID(),
  };
  const input = adapter.normalize({ text: PROBE_SPEECH_TEXT }, context);
  const answer = await sendProbeRequest(
    target,
    adapter.buildRequest(input, context),
    SYNTHESIS_BODY_MAX_BYTES,
  );
  const judgement = judgeStatus(answer, SYNTHESIS_STATUS_RULES, target);
  if (judgement.outcome !== 'ok') return { judgement, egressNodeName: answer.egressNodeName };
  try {
    adapter.interpretResponse(
      { status: answer.status, headers: answer.headers, body: answer.body },
      input,
      context,
    );
    return { judgement, egressNodeName: answer.egressNodeName };
  } catch (error) {
    if (!(error instanceof AdapterContractError)) throw error;
    const outcome = classifyFrameFailure(answer.body);
    const reason = `${OUTCOME_REASONS[outcome]} (the synthesis was refused)`;
    return {
      judgement: { outcome, reason, httpStatus: answer.status },
      egressNodeName: answer.egressNodeName,
    };
  }
}

/* ------------------------------------------------------------------ failures */

function failedRun(outcome: ProbeOutcome, reason: string): ProbeRun {
  return { judgement: { outcome, reason } };
}

function describeNetworkCause(error: Error, secret: string): string {
  const cause = (error as { cause?: { code?: unknown } }).cause;
  if (typeof cause?.code === 'string') return cause.code;
  return redactPreview(error.message, [secret], NETWORK_DETAIL_MAX, error.name);
}

/**
 * Turn a thrown error into an outcome. The admin's own cancellation is not an outcome and
 * is rethrown: nothing may be booked for a probe nobody waited for.
 */
function describeProbeFailure(error: unknown, target: ProbeTarget): ProbeRun {
  if (target.callerSignal?.aborted) throw error;
  if (target.timeoutSignal.aborted) {
    return failedRun(
      'unreachable',
      `the upstream did not answer within ${Math.ceil(target.timeoutMs / 1000)} s`,
    );
  }
  if (error instanceof EgressError) {
    const detail = redactPreview(error.message, [target.secret], NETWORK_DETAIL_MAX);
    return failedRun('unreachable', `no usable egress route: ${detail}`);
  }
  if (error instanceof AdapterContractError) {
    return failedRun('unverifiable', 'the test request could not be built for this upstream');
  }
  if (!(error instanceof Error)) throw error;
  return failedRun(
    'unreachable',
    `the upstream could not be reached: ${describeNetworkCause(error, target.secret)}`,
  );
}

async function runRecipe(target: ProbeTarget): Promise<ProbeRun> {
  const recipe = target.preset.probe;
  try {
    return recipe.kind === 'http'
      ? await runHttpRecipe(target, recipe)
      : await runSynthesisRecipe(target);
  } catch (error) {
    return describeProbeFailure(error, target);
  }
}

/* ------------------------------------------------------------------ booking */

/** Outcomes that say something about the key itself; the others only touch the check columns. */
const VERDICT_KINDS: Readonly<Partial<Record<ProbeOutcome, CredentialVerdict['kind']>>> = {
  ok: 'ok',
  invalid_credentials: 'invalid',
  rate_limited: 'rate_limited',
};

function verdictFor(judgement: Judgement): CredentialVerdict | null {
  const kind = VERDICT_KINDS[judgement.outcome];
  if (kind === undefined) return null;
  return {
    kind,
    status: judgement.httpStatus ?? null,
    message: kind === 'ok' ? null : judgement.reason,
    retryAfterMs: judgement.retryAfterMs,
  };
}

interface SettleInput {
  provider: CapabilityProviderRow;
  credential: CapabilityCredentialListRow;
  run: ProbeRun;
  latencyMs: number;
  now: number;
  actor: string;
  secret: string;
}

/** Book the probe, record the event and shape the result. */
function settleProbe(input: SettleInput): ProbeResult {
  const { judgement } = input.run;
  const check = { outcome: judgement.outcome, latencyMs: input.latencyMs };
  const verdict = verdictFor(judgement);
  if (verdict) {
    bookCapabilityOutcome({
      credentialId: input.credential.id,
      verdict,
      source: 'probe',
      now: input.now,
      check,
      secrets: [input.secret],
      actor: input.actor,
    });
  } else {
    recordCapabilityCheck({ credentialId: input.credential.id, check, now: input.now });
  }
  appendCapabilityEvent({
    capabilityId: input.provider.capability_id,
    providerId: input.provider.id,
    credentialId: input.credential.id,
    label: input.credential.label,
    kind: 'credential_tested',
    status: judgement.httpStatus ?? null,
    detail: `${judgement.outcome}: ${judgement.reason}`,
    actor: input.actor,
    secrets: [input.secret],
    now: input.now,
  });
  return {
    outcome: judgement.outcome,
    latencyMs: input.latencyMs,
    ...(judgement.httpStatus === undefined ? {} : { httpStatus: judgement.httpStatus }),
    reason: judgement.reason,
    ...(input.run.egressNodeName === undefined ? {} : { egressNodeName: input.run.egressNodeName }),
  };
}

/** A key that cannot be decrypted is the credential's own fault: book it as an error. */
function settleUndecryptable(
  provider: CapabilityProviderRow,
  credential: CapabilityCredentialListRow,
  options: { now: number; actor: string },
): ProbeResult {
  const check = { outcome: 'unverifiable' as const, latencyMs: 0 };
  bookCapabilityOutcome({
    credentialId: credential.id,
    verdict: { kind: 'error', status: null, message: DECRYPT_FAILURE_REASON },
    source: 'probe',
    now: options.now,
    check,
    actor: options.actor,
  });
  appendCapabilityEvent({
    capabilityId: provider.capability_id,
    providerId: provider.id,
    credentialId: credential.id,
    label: credential.label,
    kind: 'credential_tested',
    detail: `unverifiable: ${DECRYPT_FAILURE_REASON}`,
    actor: options.actor,
    now: options.now,
  });
  return { outcome: 'unverifiable', latencyMs: 0, reason: DECRYPT_FAILURE_REASON };
}

/* ------------------------------------------------------------------ credential probe */

const PROBES_KEY = Symbol.for('aragon.capabilityProbes');

type InFlightMap = Map<string, Promise<ProbeResult>>;

/** Process-wide in-flight map; `globalThis` so duplicated bundles share one. */
function inFlightProbes(): InFlightMap {
  const holder = globalThis as unknown as Record<symbol, InFlightMap | undefined>;
  let map = holder[PROBES_KEY];
  if (!map) {
    map = new Map();
    holder[PROBES_KEY] = map;
  }
  return map;
}

/** Throttle is judged on the stored `last_checked_at`, so it survives restarts and workers. */
function assertNotThrottled(lastCheckedAt: number | null, now: number): void {
  const throttleMs = getMediaProbeThrottleMs();
  if (throttleMs <= 0 || lastCheckedAt === null) return;
  const elapsed = now - Number(lastCheckedAt);
  if (elapsed < 0 || elapsed >= throttleMs) return;
  throw new ProbeThrottledError(Math.ceil((throttleMs - elapsed) / 1000));
}

function buildTarget(
  provider: CapabilityProviderRow,
  preset: ProviderPreset,
  secret: string,
  options: ProbeOptions & { now: number },
): ProbeTarget {
  const timeoutMs = Math.min(Number(provider.timeout_ms), PROBE_TIMEOUT_CAP_MS);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return {
    provider,
    preset,
    params: parseProviderParams(provider),
    secret,
    now: options.now,
    fetchImpl: options.fetchImpl,
    timeoutMs,
    timeoutSignal,
    callerSignal: options.signal,
    signal: options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal,
  };
}

async function runCredentialProbe(
  credentialId: string,
  options: ProbeOptions,
): Promise<ProbeResult> {
  const now = options.now ?? Date.now();
  const actor = options.actor ?? CAPABILITY_SYSTEM_ACTORS.probe;
  const credential = getCredential(credentialId);
  if (!credential) throw new CapabilityNotFoundError('credential not found');
  assertNotThrottled(credential.last_checked_at, now);
  const provider = requireProvider(credential.provider_id);
  let secret: string;
  try {
    secret = openCapabilityCredential(credentialId);
  } catch (error) {
    if (!(error instanceof EncryptionError)) throw error;
    return settleUndecryptable(provider, credential, { now, actor });
  }
  const preset = getPreset(provider.preset);
  const startedAt = Date.now();
  const run: ProbeRun = preset
    ? await runRecipe(buildTarget(provider, preset, secret, { ...options, now }))
    : failedRun('unverifiable', 'the preset of this upstream is no longer supported');
  const latencyMs = Math.max(0, Date.now() - startedAt);
  return settleProbe({ provider, credential, run, latencyMs, now, actor, secret });
}

/**
 * Probe one credential and book the result. Works on a disabled or expired credential, a
 * disabled upstream and a switched-off capability (RV-14): the admin route owns `withAdmin`.
 *
 * Concurrent calls for the same credential share one in-flight probe. A credential probed
 * less than `MEDIA_PROBE_THROTTLE_MS` ago is refused.
 *
 * @throws CapabilityNotFoundError when the credential does not exist.
 * @throws ProbeThrottledError when it was checked a moment ago.
 */
export function probeCredential(
  credentialId: string,
  options: ProbeOptions = {},
): Promise<ProbeResult> {
  const running = inFlightProbes();
  const shared = running.get(credentialId);
  if (shared) return shared;
  const probe = runCredentialProbe(credentialId, options);
  running.set(credentialId, probe);
  const release = (): void => {
    if (running.get(credentialId) === probe) running.delete(credentialId);
  };
  probe.then(release, release);
  return probe;
}

/* ------------------------------------------------------------------ upstream probe */

/**
 * The credential an upstream-level test uses by default: the first serviceable one by
 * position; failing that an enabled one (expired), then any. `undefined` = empty pool.
 */
function pickCredentialToProbe(providerId: string, now: number): string | undefined {
  return queryOne<{ id: string }>(
    `SELECT id FROM capability_credentials WHERE provider_id = ?
      ORDER BY CASE WHEN enabled = 1 AND (expires_at IS NULL OR expires_at > ?) THEN 0
                    WHEN enabled = 1 THEN 1 ELSE 2 END,
               position ASC, id ASC
      LIMIT 1`,
    [providerId, now],
  )?.id;
}

/**
 * Probe an upstream with one of its credentials and store the result in
 * `capability_providers.last_test_*` (it feeds the readiness `degraded` judgement).
 *
 * @throws CapabilityNotFoundError when the upstream (or the named credential) does not exist.
 * @throws NoCredentialError when the upstream has no credential at all.
 * @throws ProbeThrottledError when the chosen credential was checked a moment ago.
 */
export async function probeProvider(
  providerId: string,
  options: ProviderProbeOptions = {},
): Promise<ProbeResult & { credentialId: string }> {
  const now = options.now ?? Date.now();
  const provider = requireProvider(providerId);
  const credentialId =
    options.credentialId === undefined
      ? pickCredentialToProbe(providerId, now)
      : requireCredential(providerId, options.credentialId).id;
  if (credentialId === undefined) throw new NoCredentialError();
  const result = await probeCredential(credentialId, options);
  touchProviderLastTest({
    providerId,
    outcome: result.outcome,
    latencyMs: result.latencyMs,
    reason: result.reason ?? null,
    now,
  });
  appendCapabilityEvent({
    capabilityId: provider.capability_id,
    providerId,
    label: provider.name,
    kind: 'provider_tested',
    status: result.httpStatus ?? null,
    detail: `${result.outcome}: ${result.reason ?? ''}`,
    actor: options.actor ?? CAPABILITY_SYSTEM_ACTORS.probe,
    now,
  });
  return { ...result, credentialId };
}
