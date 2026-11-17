import {
  PROBE_OUTCOMES,
  type AddCredentialsResult,
  type BulkCredentialResult,
  type CapabilityCredentialHealth,
  type CredentialDto,
  type CredentialPage,
  type CredentialState,
  type CredentialSummaryDto,
  type CredentialTestResult,
  type EventDto,
  type LiveTestResultDto,
  type ProbeOutcome,
  type ProbeResultDto,
} from '@/components/console/capability-types';
import { dataOf, objectOf } from './airports-shapes';
import {
  oneOf,
  readNumber,
  readRecord,
  readRows,
  readText,
} from './capability-shapes';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';

/**
 * Wire readers of an upstream's credential pool, its tests and its timeline (lesson L-2).
 *
 * The secret never crosses the wire, so none of these readers has a field for it: a row
 * carries the masked tail (`keyHint`) only. A row that arrives without its `state` is filed
 * with the server's own precedence instead of blanking the table.
 */

const HEALTHS: readonly CapabilityCredentialHealth[] = [
  'unknown',
  'ok',
  'rate_limited',
  'invalid',
  'exhausted',
  'error',
];
const CREDENTIAL_STATES: readonly CredentialState[] = [
  'available',
  'cooling',
  'invalid',
  'exhausted',
  'disabled',
  'expired',
];

/* ------------------------------------------------------------------ credentials */

/** One pool row. The key itself is never part of the answer, only its masked tail. */
export function normalizeCredential(raw: unknown, now: number = Date.now()): CredentialDto {
  const record = objectOf(raw, 'credential');
  const id = readIdentifier(record.id, 'credential');
  const enabled = record.enabled === true;
  const health = oneOf(record.health, HEALTHS) ?? 'unknown';
  const cooldownUntil = readOptionalCount(record.cooldownUntil);
  const expiresAt = readOptionalCount(record.expiresAt);
  return {
    id,
    providerId: readText(record.providerId),
    label: readOptionalText(record.label) ?? id,
    keyHint: readText(record.keyHint),
    enabled,
    position: readCount(record.position),
    health,
    state:
      oneOf(record.state, CREDENTIAL_STATES) ??
      deriveState({ enabled, health, cooldownUntil, expiresAt }, now),
    consecutiveFailures: readCount(record.consecutiveFailures),
    cooldownUntil,
    lastStatus: readOptionalCount(record.lastStatus),
    lastError: readOptionalText(record.lastError),
    lastCheckedAt: readOptionalCount(record.lastCheckedAt),
    lastCheckLatencyMs: readOptionalCount(record.lastCheckLatencyMs),
    lastCheckOutcome: oneOf(record.lastCheckOutcome, PROBE_OUTCOMES),
    lastUsedAt: readOptionalCount(record.lastUsedAt),
    lastSuccessAt: readOptionalCount(record.lastSuccessAt),
    lastFailureAt: readOptionalCount(record.lastFailureAt),
    successCount: readCount(record.successCount),
    failureCount: readCount(record.failureCount),
    note: readOptionalText(record.note),
    expiresAt,
    rpmLimit: readOptionalCount(record.rpmLimit),
    createdAt: readCount(record.createdAt),
    updatedAt: readCount(record.updatedAt),
  };
}

/** The server's own precedence, for a row that arrived without its `state`. */
function deriveState(
  row: Pick<CredentialDto, 'enabled' | 'health' | 'cooldownUntil' | 'expiresAt'>,
  now: number,
): CredentialState {
  if (!row.enabled) return 'disabled';
  if (row.expiresAt !== null && row.expiresAt <= now) return 'expired';
  if (row.health === 'invalid' || row.health === 'exhausted') return row.health;
  return row.cooldownUntil !== null && row.cooldownUntil > now ? 'cooling' : 'available';
}

/** The filter-bar counters of a pool. */
export function normalizeCredentialSummary(raw: unknown): CredentialSummaryDto {
  const record = readRecord(raw);
  const invalid = readCount(record.invalid);
  const exhausted = readCount(record.exhausted);
  return {
    total: readCount(record.total),
    available: readCount(record.available),
    cooling: readCount(record.cooling),
    invalid,
    exhausted,
    disabled: readCount(record.disabled),
    expired: readCount(record.expired),
    failed: readOptionalCount(record.failed) ?? invalid + exhausted,
  };
}

/** `{data: CredentialDto[], total, summary}`. */
export function normalizeCredentialPage(payload: unknown): CredentialPage {
  const data = dataOf(payload, 'credential list');
  if (!Array.isArray(data)) throw protocolShapeError('credential list');
  const envelope = payload as { total?: unknown; summary?: unknown };
  return {
    data: data.map((row) => normalizeCredential(row)),
    total: readOptionalCount(envelope.total) ?? data.length,
    summary: normalizeCredentialSummary(envelope.summary),
  };
}

/** What an add did: `added`, `duplicates` and the unusable lines by number and reason. */
export function normalizeAddResult(raw: unknown): AddCredentialsResult {
  const record = objectOf(raw, 'credential import');
  const invalid = readRows(record.invalid).map((entry) => {
    const line = readRecord(entry);
    return { line: readCount(line.line), reason: readText(line.reason) };
  });
  return {
    added: readCount(record.added),
    duplicates: readCount(record.duplicates),
    invalid,
    invalidTotal: readOptionalCount(record.invalidTotal) ?? invalid.length,
  };
}

/** `{affected, skipped}` of a bulk action. */
export function normalizeBulkResult(raw: unknown): BulkCredentialResult {
  const record = objectOf(raw, 'bulk result');
  return { affected: readCount(record.affected), skipped: readCount(record.skipped) };
}

/* ------------------------------------------------------------------ tests */

/** The answer of one probe: outcome, latency, redacted reason and the egress node it used. */
export function normalizeProbeResult(raw: unknown): ProbeResultDto {
  const record = objectOf(raw, 'probe result');
  return {
    outcome: oneOf(record.outcome, PROBE_OUTCOMES) ?? 'unverifiable',
    latencyMs: readNumber(record.latencyMs, 0),
    httpStatus: readOptionalCount(record.httpStatus),
    reason: readOptionalText(record.reason),
    egressNodeName: readOptionalText(record.egressNodeName),
  };
}

/** `{result, credential}`: the probe answer plus the refreshed row (lesson L-14). */
export function normalizeCredentialTest(raw: unknown): CredentialTestResult {
  const record = objectOf(raw, 'credential test');
  return {
    result: normalizeProbeResult(record.result),
    credential: normalizeCredential(record.credential),
  };
}

function normalizePreview(raw: unknown): LiveTestResultDto['preview'] {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const preview: NonNullable<LiveTestResultDto['preview']> = {};
  const assetId = readOptionalText(record.assetId);
  const jobId = readOptionalText(record.jobId);
  if (assetId !== null) preview.assetId = assetId;
  if (jobId !== null) preview.jobId = jobId;
  if (Array.isArray(record.items)) preview.items = record.items.map(readRecord);
  return preview;
}

/** A live test result; a failed sample is a result (`ok: false`), not an error. */
export function normalizeLiveResult(raw: unknown): LiveTestResultDto {
  const record = objectOf(raw, 'live test');
  const nodeName = readOptionalText(readRecord(record.egress).nodeName);
  const failure = readRecord(record.error);
  const code = readOptionalText(failure.code);
  return {
    ok: record.ok === true,
    outcome: oneOf<ProbeOutcome>(record.outcome, PROBE_OUTCOMES),
    failure: readOptionalText(record.failure),
    latencyMs: readNumber(record.latencyMs, 0),
    credentialLabel: readText(record.credentialLabel),
    egress: nodeName === null ? null : { nodeName },
    preview: normalizePreview(record.preview),
    error: code === null ? null : { code, message: readText(failure.message) },
  };
}

/* ------------------------------------------------------------------ events */

/** One timeline row; an unparsable timestamp reads as `0` (shown as unknown). */
export function normalizeEvent(raw: unknown): EventDto {
  const record = objectOf(raw, 'event');
  return {
    id: readIdentifier(record.id, 'event'),
    capabilityId: readText(record.capabilityId),
    providerId: readText(record.providerId),
    credentialId: readText(record.credentialId),
    label: readText(record.label),
    kind: readText(record.kind),
    fromHealth: readOptionalText(record.fromHealth),
    toHealth: readOptionalText(record.toHealth),
    status: readOptionalCount(record.status),
    detail: readOptionalText(record.detail),
    actor: readText(record.actor),
    actorLabel: readOptionalText(record.actorLabel),
    createdAt: readCount(record.createdAt),
  };
}
