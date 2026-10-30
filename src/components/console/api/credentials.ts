import {
  CREDENTIAL_AVAILABILITIES,
  CREDENTIAL_HEALTHS,
  type CreateCredentialPayload,
  type CredentialAvailability,
  type CredentialBulkAction,
  type CredentialBulkResult,
  type CredentialHealth,
  type CredentialListPage,
  type CredentialListQuery,
  type CredentialProbeResult,
  type CredentialPublic,
  type CredentialSummary,
  type CredentialTestOutcome,
  type ImportInvalidLine,
  type ImportKeysPayload,
  type ImportReport,
  type UpdateCredentialPayload,
} from '@/components/console/types';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';
import { adminRequest, unwrapData, unwrapList } from './transport';

/**
 * Provider credential pool client (`/api/admin/providers/[id]/credentials/**`).
 *
 * A pool row is addressed by id and selected, toggled and deleted by id, so an id that is
 * missing or blank is a protocol fault. Everything else degrades to a renderable value (a
 * counter to `0`, an unknown health to `unknown`) instead of `NaN` or `undefined` inside a
 * table cell. No payload here ever carries a key: only `maskedKey` comes back, and the
 * plaintext leaves the browser only inside the create / update / import request bodies.
 */

/** Wire timestamps are ISO strings; a numeric epoch is tolerated and normalised. */
function readTimestamp(value: unknown): string | null {
  if (typeof value === 'string') return readOptionalText(value);
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  return null;
}

/** Any finite integer, negative included (`position` goes below zero for "make primary"). */
function readInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}

function readHealth(value: unknown): CredentialHealth {
  return (CREDENTIAL_HEALTHS as readonly unknown[]).includes(value)
    ? (value as CredentialHealth)
    : 'unknown';
}

/** The server derives availability from its clock; fall back to what the row implies. */
function readAvailability(
  value: unknown,
  enabled: boolean,
  cooldownUntil: string | null,
): CredentialAvailability {
  if ((CREDENTIAL_AVAILABILITIES as readonly unknown[]).includes(value)) {
    return value as CredentialAvailability;
  }
  if (!enabled) return 'disabled';
  return cooldownUntil !== null && Date.parse(cooldownUntil) > Date.now() ? 'cooling' : 'available';
}

/** One key of a pool. */
export function normalizeCredential(raw: unknown): CredentialPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('credential');
  const record = raw as Record<string, unknown>;
  const enabled = record.enabled === true;
  const cooldownUntil = readTimestamp(record.cooldownUntil);
  return {
    id: readIdentifier(record.id, 'credential'),
    providerId: readOptionalText(record.providerId) ?? '',
    label: readOptionalText(record.label) ?? 'Untitled key',
    maskedKey: typeof record.maskedKey === 'string' ? record.maskedKey : '',
    enabled,
    health: readHealth(record.health),
    availability: readAvailability(record.availability, enabled, cooldownUntil),
    cooldownUntil,
    consecutiveFailures: readCount(record.consecutiveFailures),
    lastStatus: readOptionalCount(record.lastStatus),
    lastError: readOptionalText(record.lastError),
    lastCheckedAt: readTimestamp(record.lastCheckedAt),
    lastCheckLatencyMs: readOptionalCount(record.lastCheckLatencyMs),
    lastUsedAt: readTimestamp(record.lastUsedAt),
    lastSuccessAt: readTimestamp(record.lastSuccessAt),
    lastFailureAt: readTimestamp(record.lastFailureAt),
    successCount: readCount(record.successCount),
    failureCount: readCount(record.failureCount),
    position: readInteger(record.position),
    createdAt: readTimestamp(record.createdAt),
    updatedAt: readTimestamp(record.updatedAt),
  };
}

/** Pool counters; a missing block reads as an empty pool rather than a failure. */
export function normalizeCredentialSummary(raw: unknown): CredentialSummary {
  const record = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    total: readCount(record.total),
    enabled: readCount(record.enabled),
    available: readCount(record.available),
    cooling: readCount(record.cooling),
    attention: readCount(record.attention),
    disabled: readCount(record.disabled),
  };
}

/** One probe answer; the message is mandatory for the toast, so a blank one gets a default. */
export function normalizeProbeResult(raw: unknown): CredentialProbeResult {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('key test');
  const record = raw as Record<string, unknown>;
  return {
    ok: record.ok === true,
    inconclusive: record.inconclusive === true,
    health: readHealth(record.health),
    status: readOptionalCount(record.status),
    latencyMs: readOptionalCount(record.latencyMs),
    message: readOptionalText(record.message) ?? 'The key test returned no message.',
    checkedAt: readTimestamp(record.checkedAt),
  };
}

function normalizeInvalidLines(raw: unknown): ImportInvalidLine[] {
  if (!Array.isArray(raw)) return [];
  const lines: ImportInvalidLine[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const line = readCount(record.line);
    if (line > 0) lines.push({ line, reason: readOptionalText(record.reason) ?? 'invalid' });
  }
  return lines;
}

/** The (dry-run) import report: counts only, never a line of the file. */
export function normalizeImportReport(raw: unknown): ImportReport {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('import report');
  const record = raw as Record<string, unknown>;
  const invalid = normalizeInvalidLines(record.invalid);
  return {
    dryRun: record.dryRun === true,
    totalLines: readCount(record.totalLines),
    blankLines: readCount(record.blankLines),
    commentLines: readCount(record.commentLines),
    candidates: readCount(record.candidates),
    imported: readCount(record.imported),
    duplicateInFile: readCount(record.duplicateInFile),
    alreadyInPool: readCount(record.alreadyInPool),
    invalid,
    invalidTotal: Math.max(readCount(record.invalidTotal), invalid.length),
    credentialIds: Array.isArray(record.credentialIds)
      ? record.credentialIds.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

function credentialsPath(providerId: string): string {
  return `/providers/${encodeURIComponent(providerId)}/credentials`;
}

function credentialPath(providerId: string, credentialId: string): string {
  return `${credentialsPath(providerId)}/${encodeURIComponent(credentialId)}`;
}

/** Query string of the list endpoint; blank, `all` and absent values are left out. */
export function buildCredentialsQuery(query: CredentialListQuery = {}): string {
  const params = new URLSearchParams();
  const search = query.search?.trim() ?? '';
  if (search.length > 0) params.set('search', search);
  if (query.status !== undefined && query.status !== 'all') params.set('status', query.status);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

/** One page of a pool (cursor pagination) with the pool-wide counters. */
export async function listCredentials(
  providerId: string,
  query: CredentialListQuery = {},
  signal?: AbortSignal,
): Promise<CredentialListPage> {
  const payload = await adminRequest(
    `${credentialsPath(providerId)}${buildCredentialsQuery(query)}`,
    { signal },
  );
  const { data, nextCursor } = unwrapList<unknown>(payload);
  const summary = (payload as { summary?: unknown }).summary;
  return {
    data: data.map(normalizeCredential),
    nextCursor,
    summary: normalizeCredentialSummary(summary),
  };
}

export async function getCredential(
  providerId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<CredentialPublic> {
  const payload = await adminRequest(credentialPath(providerId, credentialId), { signal });
  return normalizeCredential(unwrapData<unknown>(payload));
}

/** Add one key (201). The plaintext is in this request body only. */
export async function createCredential(
  providerId: string,
  input: CreateCredentialPayload,
  signal?: AbortSignal,
): Promise<CredentialPublic> {
  const payload = await adminRequest(credentialsPath(providerId), {
    method: 'POST',
    body: input,
    signal,
  });
  return normalizeCredential(unwrapData<unknown>(payload));
}

export async function updateCredential(
  providerId: string,
  credentialId: string,
  patch: UpdateCredentialPayload,
  signal?: AbortSignal,
): Promise<CredentialPublic> {
  const payload = await adminRequest(credentialPath(providerId, credentialId), {
    method: 'PATCH',
    body: patch,
    signal,
  });
  return normalizeCredential(unwrapData<unknown>(payload));
}

/** Delete one key; a key of another provider is a 404, never a silent success. */
export async function deleteCredential(
  providerId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<void> {
  await adminRequest(credentialPath(providerId, credentialId), { method: 'DELETE', signal });
}

/** Probe one key. A failed probe is a successful request (`result.ok === false`). */
export async function testCredential(
  providerId: string,
  credentialId: string,
  signal?: AbortSignal,
): Promise<CredentialTestOutcome> {
  const payload = await adminRequest(`${credentialPath(providerId, credentialId)}/test`, {
    method: 'POST',
    signal,
  });
  const data = unwrapData<unknown>(payload);
  if (data === null || typeof data !== 'object') throw protocolShapeError('key test');
  const record = data as Record<string, unknown>;
  return {
    credential: normalizeCredential(record.credential),
    result: normalizeProbeResult(record.result),
  };
}

/** Enable, disable, delete or reset up to 500 keys in one request. */
export async function bulkCredentials(
  providerId: string,
  action: CredentialBulkAction,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<CredentialBulkResult> {
  const payload = await adminRequest(`${credentialsPath(providerId)}/bulk`, {
    method: 'POST',
    body: { action, ids },
    signal,
  });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  return {
    affected: readCount(record.affected),
    missing: Array.isArray(record.missing)
      ? record.missing.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

/** Import a `.txt` key list; with `dryRun` the server only reports what it would do. */
export async function importCredentials(
  providerId: string,
  input: ImportKeysPayload,
  signal?: AbortSignal,
): Promise<ImportReport> {
  const payload = await adminRequest(`${credentialsPath(providerId)}/import`, {
    method: 'POST',
    body: input,
    signal,
  });
  return normalizeImportReport(unwrapData<unknown>(payload));
}
