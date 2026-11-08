import {
  CREDENTIAL_AVAILABILITIES,
  CREDENTIAL_EXPIRIES,
  CREDENTIAL_HEALTHS,
  CREDENTIAL_PROBE_DECIDERS,
  CREDENTIAL_PROBE_LEG_NAMES,
  type CreateCredentialPayload,
  type CredentialAvailability,
  type CredentialBulkAction,
  type CredentialBulkResult,
  type CredentialBulkScope,
  type CredentialExpiry,
  type CredentialHealth,
  type CredentialListPage,
  type CredentialListQuery,
  type CredentialProbeLeg,
  type CredentialProbeResult,
  type CredentialPublic,
  type CredentialRestoreFailureReason,
  type CredentialRestoreReport,
  type CredentialSummary,
  type CredentialTestOutcome,
  type ImportDuplicate,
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

/** The server derives expiry too; without it the date alone decides. */
function readExpiry(value: unknown, expiresAt: string | null): CredentialExpiry {
  if ((CREDENTIAL_EXPIRIES as readonly unknown[]).includes(value)) return value as CredentialExpiry;
  if (expiresAt === null) return 'none';
  const left = Date.parse(expiresAt) - Date.now();
  if (left <= 0) return 'expired';
  return left <= 7 * 24 * 60 * 60 * 1000 ? 'soon' : 'ok';
}

/** One key of a pool. */
export function normalizeCredential(raw: unknown): CredentialPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('credential');
  const record = raw as Record<string, unknown>;
  const enabled = record.enabled === true;
  const cooldownUntil = readTimestamp(record.cooldownUntil);
  const expiresAt = readTimestamp(record.expiresAt);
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
    note: readOptionalText(record.note),
    expiresAt,
    expiry: readExpiry(record.expiry, expiresAt),
    rpmLimit: readOptionalCount(record.rpmLimit),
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

/** One probe leg; a leg without a usable name is dropped rather than rendered as blanks. */
export function normalizeProbeLeg(raw: unknown): CredentialProbeLeg | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const name = record.name;
  if (!(CREDENTIAL_PROBE_LEG_NAMES as readonly unknown[]).includes(name)) return null;
  return {
    name: name as CredentialProbeLeg['name'],
    attempted: record.attempted === true,
    ok: record.ok === true,
    inconclusive: record.inconclusive === true,
    status: readOptionalCount(record.status),
    latencyMs: readOptionalCount(record.latencyMs),
    model: readOptionalText(record.model),
    message: readOptionalText(record.message) ?? '',
  };
}

function normalizeProbeLegs(raw: unknown): CredentialProbeLeg[] {
  if (!Array.isArray(raw)) return [];
  const legs: CredentialProbeLeg[] = [];
  for (const entry of raw) {
    const leg = normalizeProbeLeg(entry);
    if (leg !== null) legs.push(leg);
  }
  return legs;
}

function readDecider(value: unknown): CredentialProbeResult['decidedBy'] {
  return (CREDENTIAL_PROBE_DECIDERS as readonly unknown[]).includes(value)
    ? (value as CredentialProbeResult['decidedBy'])
    : 'models';
}

/**
 * One probe answer; the message is mandatory for the toast, so a blank one gets a default.
 *
 * Everything the two-leg probe added degrades to the old reading when the server is older
 * than this console: a missing `legs` is `[]`, a missing `decidedBy` is `'models'`, and a
 * malformed leg is dropped instead of throwing (`spec.md` AC-13).
 */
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
    decidedBy: readDecider(record.decidedBy),
    legs: normalizeProbeLegs(record.legs),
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

function normalizeDuplicates(raw: unknown): ImportDuplicate[] {
  if (!Array.isArray(raw)) return [];
  const rows: ImportDuplicate[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const line = readCount(record.line);
    if (line > 0) rows.push({ line, existingLabel: readOptionalText(record.existingLabel) ?? '' });
  }
  return rows;
}

/** The (dry-run) import report: counts only, never a line of the file. */
export function normalizeImportReport(raw: unknown): ImportReport {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('import report');
  const record = raw as Record<string, unknown>;
  const invalid = normalizeInvalidLines(record.invalid);
  const duplicates = normalizeDuplicates(record.duplicates);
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
    duplicates,
    duplicatesTotal: Math.max(readCount(record.duplicatesTotal), duplicates.length),
  };
}

export function credentialsPath(providerId: string): string {
  return `/providers/${encodeURIComponent(providerId)}/credentials`;
}

export function credentialPath(providerId: string, credentialId: string): string {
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
  if (query.sort !== undefined && query.sort !== 'priority') params.set('sort', query.sort);
  if (query.order === 'desc') params.set('order', 'desc');
  if (query.offset !== undefined && query.offset > 0) params.set('offset', String(query.offset));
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
    total: readOptionalCount((payload as { total?: unknown }).total),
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

/** Extra inputs of a bulk request beyond the scope: the date of `set-expiry`, an abort. */
export interface BulkOptions {
  expiresAt?: string;
  signal?: AbortSignal;
}

/** What a delete answers: the id, and the recycle-bin batch an undo addresses. */
export interface DeleteResponse {
  id: string;
  batchId: string | null;
  /** ISO moment until which the key can be restored; absent on an older server. */
  restorableUntil: string | null;
}

/**
 * Delete one key; a key of another provider is a 404, never a silent success.
 *
 * The console deletes through `POST .../bulk` (one code path for one key and for many);
 * this call is what scripts and older clients use, and it answers the same batch id.
 */
export async function deleteCredential(
  providerId: string,
  credentialId: string,
  options: BulkOptions | AbortSignal = {},
): Promise<DeleteResponse> {
  const extra: BulkOptions = options instanceof AbortSignal ? { signal: options } : options;
  const payload = await adminRequest(credentialPath(providerId, credentialId), {
    method: 'DELETE',
    signal: extra.signal,
  });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  return {
    id: readOptionalText(record.id) ?? credentialId,
    batchId: readOptionalText(record.batchId),
    restorableUntil: readTimestamp(record.restorableUntil),
  };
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

const RESTORE_REASONS: readonly CredentialRestoreFailureReason[] = [
  'not_found',
  'expired',
  'already_present',
  'pool_full',
  'corrupt',
];

function readRestoreReason(value: unknown): CredentialRestoreFailureReason {
  return (RESTORE_REASONS as readonly unknown[]).includes(value)
    ? (value as CredentialRestoreFailureReason)
    : 'not_found';
}

/** The scope as the wire wants it: an id list stays `ids`, a filter carries its count. */
function bulkScopeBody(scope: readonly string[] | CredentialBulkScope): Record<string, unknown> {
  if (Array.isArray(scope)) return { ids: scope };
  const given = scope as CredentialBulkScope;
  if ('ids' in given) return { ids: given.ids };
  return { filter: given.filter, expectedTotal: given.expectedTotal };
}

/**
 * Enable, disable, delete, reset or (un)set the expiry of keys in one request.
 *
 * `scope` is an id array (up to 500) or `{filter, expectedTotal}`; a filter whose match
 * count moved since the operator confirmed it fails with `isScopeChanged(error)` and
 * changes nothing.
 */
export async function bulkCredentials(
  providerId: string,
  action: CredentialBulkAction,
  scope: readonly string[] | CredentialBulkScope,
  options: BulkOptions | AbortSignal = {},
): Promise<CredentialBulkResult> {
  const extra: BulkOptions = options instanceof AbortSignal ? { signal: options } : options;
  const body: Record<string, unknown> = { action, ...bulkScopeBody(scope) };
  if (extra.expiresAt !== undefined) body.expiresAt = extra.expiresAt;
  const payload = await adminRequest(`${credentialsPath(providerId)}/bulk`, {
    method: 'POST',
    body,
    signal: extra.signal,
  });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  return {
    affected: readCount(record.affected),
    missing: Array.isArray(record.missing)
      ? record.missing.filter((id): id is string => typeof id === 'string')
      : [],
    batchId: readOptionalText(record.batchId),
  };
}

/** One undo: the batch a delete returned, or explicit ids (scripts). */
export type RestoreScope = { batchId: string } | { ids: readonly string[] };

/**
 * Put deleted keys back from the recycle bin.
 *
 * A partly successful undo is still a 200 with a per-row report: the caller tells the
 * operator which keys came back and which did not, and never treats one failure as a
 * reason to leave the rest out.
 */
export async function restoreCredentials(
  providerId: string,
  scope: RestoreScope,
  signal?: AbortSignal,
): Promise<CredentialRestoreReport> {
  const body: Record<string, unknown> =
    'batchId' in scope ? { batchId: scope.batchId } : { ids: scope.ids };
  const payload = await adminRequest(`${credentialsPath(providerId)}/restore`, {
    method: 'POST',
    body,
    signal,
  });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  const failed: CredentialRestoreReport['failed'] = [];
  if (Array.isArray(record.failed)) {
    for (const entry of record.failed) {
      if (entry === null || typeof entry !== 'object') continue;
      const row = entry as Record<string, unknown>;
      const id = readOptionalText(row.id);
      if (id === null) continue;
      failed.push({ id, reason: readRestoreReason(row.reason) });
    }
  }
  return { restored: readCount(record.restored), failed };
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
