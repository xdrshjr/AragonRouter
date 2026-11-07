import { EncryptionError } from '@/lib/crypto';
import { queryOne } from '@/lib/db';
import { getProviderTestTimeoutMs } from '@/lib/env';
import { upstreamFetch } from '@/lib/egress/dispatch';
import { EgressError } from '@/lib/egress/types';
import { DIRECT_ATTEMPT, type EgressAttempt } from '@/lib/egress/types';
import type { CredentialHealth, CredentialProbeResult, Protocol } from '@/lib/types';
import { MODELS_PATH, joinUpstreamUrl, redactPreview, upstreamAuthHeaders } from '@/lib/upstream';
import {
  classifyCredentialStatus,
  recordCredentialOutcome,
  type CredentialOutcomeKind,
  type CredentialVerdict,
} from './health';
import { clearPatrolUnsupported } from './patrol-state';
import {
  findCredentialRow,
  getCredentialRow,
  openCredential,
  toCredentialPublic,
} from './repository';
import {
  CredentialConflictError,
  CredentialNotFoundError,
  PROBE_BATCH_IDS_MAX,
  PROBE_CONCURRENCY_DEFAULT,
  PROBE_CONCURRENCY_MAX,
  CredentialValidationError,
} from './validation';

/** Where a probe goes and as whom. The key is only ever held for the call. */
export interface ProbeTarget {
  baseUrl: string;
  protocol: Protocol;
  apiKey: string;
}

/** Raw result of one `GET /v1/models`, before it is booked against a credential. */
export interface UpstreamProbe {
  ok: boolean;
  inconclusive: boolean;
  kind: CredentialOutcomeKind;
  status: number | null;
  latencyMs: number;
  message: string;
  verdict: CredentialVerdict;
}

const INCONCLUSIVE_STATUSES: ReadonlySet<number> = new Set([404, 405, 501]);
const PREVIEW_LIMIT = 200;

/** The tunnel, not the upstream, failed: the key was never exercised. */
function egressInconclusive(started: number): UpstreamProbe {
  return {
    ok: false,
    inconclusive: true,
    kind: 'error',
    status: 503,
    latencyMs: Math.max(0, Date.now() - started),
    message: 'the egress node could not be dialed, so the key was not tested',
    verdict: { kind: 'error', status: 503, message: null },
  };
}

function failedProbe(
  kind: CredentialOutcomeKind,
  status: number | null,
  message: string,
  started: number,
  extra: Partial<CredentialVerdict> = {},
): UpstreamProbe {
  return {
    ok: false,
    inconclusive: false,
    kind,
    status,
    latencyMs: Math.max(0, Date.now() - started),
    message,
    verdict: { kind, status, message, ...extra },
  };
}

function successMessage(status: number, count: number | null): string {
  if (count === null) return `upstream reachable: GET /v1/models returned ${status}`;
  return `upstream reachable: GET /v1/models returned ${count} model${count === 1 ? '' : 's'}`;
}

async function readModelCount(response: Response): Promise<number | null> {
  try {
    const payload = (await response.json()) as { data?: unknown[] };
    return Array.isArray(payload?.data) ? payload.data.length : null;
  } catch {
    // A null-body status or a non-JSON body still proves the key was accepted.
    return null;
  }
}

async function readPreview(response: Response, apiKey: string): Promise<string> {
  try {
    return redactPreview(await response.text(), [apiKey], PREVIEW_LIMIT);
  } catch {
    return '';
  }
}

function classifyFailure(response: Response, preview: string, started: number, apiKey: string) {
  const status = response.status;
  const verdict = classifyCredentialStatus({
    status,
    bodyText: preview,
    retryAfter: response.headers.get('retry-after'),
  });
  const suffix = preview ? `: ${preview}` : '';
  const base = redactPreview(
    `upstream responded ${status} ${response.statusText}`.trim() + suffix,
    [apiKey],
    400,
  );
  const undecided = verdict.kind === 'request' || verdict.kind === 'model_denied';
  if (INCONCLUSIVE_STATUSES.has(status) || undecided) {
    const message =
      status === 404 || status === 405 || status === 501
        ? 'endpoint /v1/models is not offered by this provider; the key could not be verified'
        : `${base} (the key could not be verified)`;
    return {
      ok: false,
      inconclusive: true,
      kind: 'request' as const,
      status,
      latencyMs: Math.max(0, Date.now() - started),
      message,
      verdict: { kind: 'request' as const, status, message },
    } satisfies UpstreamProbe;
  }
  const message =
    verdict.kind === 'rate_limited' ? `key accepted but rate limited (${base})` : base;
  return failedProbe(verdict.kind, status, message, started, {
    retryAfterMs: verdict.retryAfterMs,
  });
}

/**
 * Probe `{baseUrl}/v1/models` with one key and a short budget.
 *
 * Never throws and never echoes the key: every upstream-derived string is scrubbed with
 * it before it is returned.
 */
export async function probeUpstream(
  target: ProbeTarget,
  fetchImpl: typeof fetch = fetch,
  egress: EgressAttempt = DIRECT_ATTEMPT,
): Promise<UpstreamProbe> {
  const started = Date.now();
  const timeoutMs = getProviderTestTimeoutMs();
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...upstreamAuthHeaders(target.protocol, target.apiKey),
  };
  try {
    const response = await upstreamFetch(
      joinUpstreamUrl(target.baseUrl, MODELS_PATH),
      {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      },
      { fetchImpl, egress },
    );
    if (response.ok || response.status === 304) {
      const count = await readModelCount(response);
      const status = response.status;
      return {
        ok: true,
        inconclusive: false,
        kind: 'ok',
        status,
        latencyMs: Math.max(0, Date.now() - started),
        message: successMessage(status, count),
        verdict: { kind: 'ok', status, message: null },
      };
    }
    const preview = await readPreview(response, target.apiKey);
    return classifyFailure(response, preview, started, target.apiKey);
  } catch (error) {
    // A node that cannot be dialed says nothing about the key: answering "inconclusive"
    // keeps `probeCredential` from booking a failure against a healthy credential.
    if (error instanceof EgressError) return egressInconclusive(started);
    const name = error instanceof Error ? error.name : '';
    const text = error instanceof Error ? error.message : String(error);
    if (name === 'TimeoutError' || /timed? ?out/i.test(text)) {
      return failedProbe('error', null, `upstream did not answer within ${timeoutMs} ms`, started);
    }
    const message = redactPreview(`upstream unreachable: ${text}`, [target.apiKey], 400);
    return failedProbe('error', null, message, started);
  }
}

/* ------------------------------------------------------------ one credential */

const PROBES_KEY = Symbol.for('aragon.credentialProbes');

/** Process-wide in-flight set; `globalThis` so duplicated bundles share one. */
function inFlightProbes(): Set<string> {
  const holder = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  let set = holder[PROBES_KEY];
  if (!set) {
    set = new Set<string>();
    holder[PROBES_KEY] = set;
  }
  return set;
}

/** True while a test of this credential is in flight (the patrol steps around it). */
export function isProbeRunning(credentialId: string): boolean {
  return inFlightProbes().has(credentialId);
}

export interface ProbeOptions {
  fetchImpl?: typeof fetch;
  /** Timeline actor for a health change this probe causes; defaults to `system:probe`. */
  actor?: string;
  /**
   * Where the probe leaves from; absent means the server's own IP.
   *
   * Without this, "test key" would succeed from the server IP while every real request is
   * expected to leave through an airport node - a very convincing false positive.
   */
  egress?: EgressAttempt;
}

export interface ProbedCredential {
  credentialId: string;
  result: CredentialProbeResult;
}

function resultFor(
  probe: UpstreamProbe,
  health: CredentialHealth,
  checkedAt: number,
): CredentialProbeResult {
  return {
    ok: probe.ok,
    inconclusive: probe.inconclusive,
    health,
    status: probe.status,
    latencyMs: probe.latencyMs,
    message: probe.message,
    checkedAt: new Date(checkedAt).toISOString(),
  };
}

function providerTarget(providerId: string): Omit<ProbeTarget, 'apiKey'> | null {
  const row = queryOne<{ base_url: string; protocol: Protocol }>(
    'SELECT base_url, protocol FROM providers WHERE id = ?',
    [providerId],
  );
  return row ? { baseUrl: row.base_url, protocol: row.protocol } : null;
}

function undecryptable(credentialId: string, now: number): CredentialProbeResult {
  const message = 'stored key cannot be decrypted; re-save it';
  recordCredentialOutcome({
    credentialId,
    verdict: { kind: 'error', status: null, message },
    source: 'probe',
    latencyMs: 0,
    now,
  });
  return {
    ok: false,
    inconclusive: false,
    health: 'error',
    status: null,
    latencyMs: 0,
    message: `stored key cannot be decrypted: ${message}`,
    checkedAt: new Date(now).toISOString(),
  };
}

/**
 * Test one pool credential and book the result (health, cooldown, last-check columns).
 *
 * An inconclusive answer (the provider has no `/v1/models`) leaves `health` and the
 * cooldown untouched: it says nothing about the key.
 *
 * @throws CredentialNotFoundError when the credential is not in that provider.
 * @throws CredentialConflictError when a test of the same credential is already running.
 */
export async function probeCredential(
  providerId: string,
  credentialId: string,
  options: ProbeOptions = {},
): Promise<CredentialProbeResult> {
  const row = getCredentialRow(providerId, credentialId);
  const target = providerTarget(providerId);
  if (!row || !target) throw new CredentialNotFoundError();
  const running = inFlightProbes();
  if (running.has(credentialId)) {
    throw new CredentialConflictError('a test for this credential is already running');
  }
  running.add(credentialId);
  try {
    let opened;
    try {
      opened = openCredential(credentialId, { includeDisabled: true });
    } catch (error) {
      if (!(error instanceof EncryptionError)) throw error;
      return undecryptable(credentialId, Date.now());
    }
    if (!opened) throw new CredentialNotFoundError();
    const probe = await probeUpstream(
      { ...target, apiKey: opened.apiKey },
      options.fetchImpl,
      options.egress,
    );
    const checkedAt = Date.now();
    recordCredentialOutcome({
      credentialId,
      verdict: probe.verdict,
      source: 'probe',
      latencyMs: probe.latencyMs,
      secrets: [opened.apiKey],
      inconclusive: probe.inconclusive,
      actor: options.actor,
      now: checkedAt,
    });
    // Proof the provider does answer /v1/models: the patrol may stop skipping it.
    if (!probe.inconclusive) clearPatrolUnsupported(providerId);
    const current = findCredentialRow(credentialId) ?? row;
    return resultFor(probe, current.health, checkedAt);
  } finally {
    running.delete(credentialId);
  }
}

/** The credential as the console lists it, after a probe booked its outcome. */
export function readCredentialAfterProbe(providerId: string, credentialId: string) {
  const row = getCredentialRow(providerId, credentialId);
  return row ? toCredentialPublic(row) : null;
}

/* ------------------------------------------------------------------- batch */

export type ProbeMode = 'sequential' | 'parallel';

export interface ProbeBatchOptions extends ProbeOptions {
  mode?: unknown;
  concurrency?: unknown;
}

export interface ProbeBatchResult {
  results: ProbedCredential[];
  summary: { ok: number; failed: number; inconclusive: number };
}

function resolveConcurrency(mode: ProbeMode, raw: unknown): number {
  if (mode === 'sequential') return 1;
  if (raw === undefined || raw === null) return PROBE_CONCURRENCY_DEFAULT;
  if (!Number.isInteger(raw) || (raw as number) < 1 || (raw as number) > PROBE_CONCURRENCY_MAX) {
    throw new CredentialValidationError(
      `concurrency must be an integer between 1 and ${PROBE_CONCURRENCY_MAX}`,
    );
  }
  return raw as number;
}

function failedResult(message: string): CredentialProbeResult {
  return {
    ok: false,
    inconclusive: false,
    health: 'unknown',
    status: null,
    latencyMs: 0,
    message,
    checkedAt: new Date().toISOString(),
  };
}

async function probeQuietly(
  providerId: string,
  credentialId: string,
  options: ProbeOptions,
): Promise<ProbedCredential> {
  try {
    return { credentialId, result: await probeCredential(providerId, credentialId, options) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'test failed';
    return { credentialId, result: failedResult(message) };
  }
}

/**
 * Test up to {@link PROBE_BATCH_IDS_MAX} credentials, one after another or with bounded
 * parallelism. Per-credential failures are reported in the result, never thrown.
 */
export async function runProbeBatch(
  providerId: string,
  ids: readonly string[],
  options: ProbeBatchOptions = {},
): Promise<ProbeBatchResult> {
  if (ids.length === 0 || ids.length > PROBE_BATCH_IDS_MAX) {
    throw new CredentialValidationError(`ids must contain 1-${PROBE_BATCH_IDS_MAX} entries`);
  }
  const mode: ProbeMode = options.mode === 'parallel' ? 'parallel' : 'sequential';
  if (options.mode !== undefined && options.mode !== 'parallel' && options.mode !== 'sequential') {
    throw new CredentialValidationError("mode must be 'sequential' or 'parallel'");
  }
  const width = resolveConcurrency(mode, options.concurrency);
  const results: ProbedCredential[] = new Array(ids.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < ids.length) {
      const index = next;
      next += 1;
      results[index] = await probeQuietly(providerId, ids[index] as string, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, ids.length) }, worker));
  const summary = { ok: 0, failed: 0, inconclusive: 0 };
  for (const { result } of results) {
    if (result.inconclusive) summary.inconclusive += 1;
    else if (result.ok) summary.ok += 1;
    else summary.failed += 1;
  }
  return { results, summary };
}
