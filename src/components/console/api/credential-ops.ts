import {
  USAGE_WINDOWS,
  type CredentialEvent,
  type CredentialEventKind,
  type CredentialEventPage,
  type CredentialFailureBreakdown,
  type CredentialFilter,
  type CredentialHealth,
  type CredentialIdScope,
  type CredentialUsage,
  type CredentialUsageRow,
  type PatrolSummary,
  type UsageBucket,
  type UsageWindow,
} from '@/components/console/types';
import { CREDENTIAL_HEALTHS } from '@/components/console/types';
import { buildCredentialsQuery, credentialPath, credentialsPath } from './credentials';
import { protocolShapeError, readCount, readOptionalCount, readOptionalText } from './shapes';
import { ApiError, adminRequest, requestBlob, unwrapData, unwrapList } from './transport';

/**
 * The operational half of the key-pool client: id scopes, the event timeline, usage, the
 * CSV export and the patrol. Same rules as `./credentials`: nothing here carries a key.
 */

/** True for the gateway's `409 scope_changed`: the filter matches a different count now. */
export function isScopeChanged(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.code === 'scope_changed';
}

/** Every id matching a filter, for "select all N matching" (one request, no paging). */
export async function listCredentialIds(
  providerId: string,
  filter: CredentialFilter = {},
  signal?: AbortSignal,
): Promise<CredentialIdScope> {
  const query = buildCredentialsQuery(filter);
  const payload = await adminRequest(`${credentialsPath(providerId)}/ids${query}`, { signal });
  const record = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(record.ids)
    ? record.ids.filter((id): id is string => typeof id === 'string')
    : [];
  const total = Math.max(readCount(record.total), ids.length);
  const scope: CredentialIdScope = { ids, total, truncated: record.truncated === true };
  const breakdown = readBreakdown(record.breakdown);
  if (breakdown !== null) scope.breakdown = breakdown;
  return scope;
}

/** The `failed` breakdown of an id scope; `null` when the server did not send one. */
function readBreakdown(raw: unknown): CredentialFailureBreakdown | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return {
    invalid: readCount(record.invalid),
    exhausted: readCount(record.exhausted),
    error: readCount(record.error),
  };
}

const EVENT_KINDS: readonly CredentialEventKind[] = [
  'created',
  'imported',
  'updated',
  'key_replaced',
  'enabled',
  'disabled',
  'deleted',
  'health_changed',
  'reset_health',
  'made_primary',
  'auto_disabled',
  'restored',
  'alert_sent',
  'alert_failed',
];

function readHealth(value: unknown): CredentialHealth | null {
  return (CREDENTIAL_HEALTHS as readonly unknown[]).includes(value)
    ? (value as CredentialHealth)
    : null;
}

function normalizeEvent(raw: unknown): CredentialEvent {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('event');
  const record = raw as Record<string, unknown>;
  const id = readOptionalText(record.id);
  if (id === null) throw protocolShapeError('event');
  const kind = (EVENT_KINDS as readonly unknown[]).includes(record.kind)
    ? (record.kind as CredentialEventKind)
    : 'updated';
  return {
    id,
    credentialId: typeof record.credentialId === 'string' ? record.credentialId : '',
    label: readOptionalText(record.label) ?? 'Key',
    kind,
    fromHealth: readHealth(record.fromHealth),
    toHealth: readHealth(record.toHealth),
    status: readOptionalCount(record.status),
    detail: readOptionalText(record.detail),
    actor: readOptionalText(record.actor) ?? 'system',
    createdAt: readOptionalText(record.createdAt) ?? new Date(0).toISOString(),
  };
}

export interface EventQuery {
  limit?: number;
  cursor?: string | null;
  kind?: CredentialEventKind;
}

function eventsQuery(query: EventQuery): string {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.kind) params.set('kind', query.kind);
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

/** The whole pool's timeline (newest first); pass `credentialId` for one key's. */
export async function listCredentialEvents(
  providerId: string,
  query: EventQuery & { credentialId?: string } = {},
  signal?: AbortSignal,
): Promise<CredentialEventPage> {
  const base = query.credentialId
    ? `${credentialPath(providerId, query.credentialId)}/events`
    : `${credentialsPath(providerId)}/events`;
  const payload = await adminRequest(`${base}${eventsQuery(query)}`, { signal });
  const { data, nextCursor } = unwrapList<unknown>(payload);
  return { data: data.map(normalizeEvent), nextCursor };
}

function normalizeBuckets(raw: unknown): UsageBucket[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object',
    )
    .map((entry) => ({
      t: readCount(entry.t),
      requests: readCount(entry.requests),
      failures: readCount(entry.failures),
    }));
}

function normalizeUsageRow(raw: unknown): CredentialUsageRow | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const credentialId = readOptionalText(record.credentialId);
  if (credentialId === null) return null;
  return {
    credentialId,
    requests: readCount(record.requests),
    failures: readCount(record.failures),
    failovers: readCount(record.failovers),
    avgLatencyMs: readOptionalCount(record.avgLatencyMs),
    inputTokens: readCount(record.inputTokens),
    outputTokens: readCount(record.outputTokens),
  };
}

export function normalizeUsage(raw: unknown): CredentialUsage {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('usage');
  const record = raw as Record<string, unknown>;
  const pool = (record.pool ?? {}) as Record<string, unknown>;
  const rate = typeof pool.failoverRate === 'number' && Number.isFinite(pool.failoverRate)
    ? Math.min(1, Math.max(0, pool.failoverRate))
    : 0;
  const window = (USAGE_WINDOWS as readonly unknown[]).includes(record.window)
    ? (record.window as UsageWindow)
    : '24h';
  const rows = Array.isArray(record.perCredential) ? record.perCredential : [];
  const usage: CredentialUsage = {
    window,
    perCredential: rows
      .map(normalizeUsageRow)
      .filter((row): row is CredentialUsageRow => row !== null),
    pool: {
      requests: readCount(pool.requests),
      failures: readCount(pool.failures),
      failoverRate: rate,
      buckets: normalizeBuckets(pool.buckets),
    },
  };
  if (Array.isArray(record.buckets)) usage.buckets = normalizeBuckets(record.buckets);
  return usage;
}

export interface UsageQuery {
  window?: UsageWindow;
  credentialId?: string;
  /** Skip the gateway's 15 s cache (the refresh button). */
  fresh?: boolean;
}

export async function getCredentialUsage(
  providerId: string,
  query: UsageQuery = {},
  signal?: AbortSignal,
): Promise<CredentialUsage> {
  const params = new URLSearchParams();
  if (query.window) params.set('window', query.window);
  if (query.credentialId) params.set('credentialId', query.credentialId);
  if (query.fresh) params.set('fresh', '1');
  const text = params.toString();
  const payload = await adminRequest(
    `${credentialsPath(providerId)}/usage${text.length > 0 ? `?${text}` : ''}`,
    { signal },
  );
  return normalizeUsage(unwrapData<unknown>(payload));
}

/** Metadata CSV of the matching keys (masked keys only). */
export function exportCredentialsCsv(
  providerId: string,
  filter: CredentialFilter = {},
  signal?: AbortSignal,
) {
  return requestBlob(`${credentialsPath(providerId)}/export${buildCredentialsQuery(filter)}`, {
    signal,
  });
}

/** Timeline of a pool (or one key) as CSV, newest first, at most 2000 rows. */
export function exportCredentialEventsCsv(
  providerId: string,
  query: { credentialId?: string; kind?: string } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  if (query.credentialId) params.set('credentialId', query.credentialId);
  if (query.kind) params.set('kind', query.kind);
  const suffix = params.size > 0 ? `?${params.toString()}` : '';
  return requestBlob(`${credentialsPath(providerId)}/events/export${suffix}`, { signal });
}

function normalizePatrolSummary(raw: unknown): PatrolSummary {
  const record = (raw ?? {}) as Record<string, unknown>;
  const summary: PatrolSummary = {
    checked: readCount(record.checked),
    ok: readCount(record.ok),
    failed: readCount(record.failed),
    inconclusive: readCount(record.inconclusive),
    autoDisabled: readCount(record.autoDisabled),
  };
  if (record.partial === true) summary.partial = true;
  if (record.unsupported === true) summary.unsupported = true;
  return summary;
}

/** "Run patrol now": check up to 10 keys right away. 409 while a patrol is running. */
export async function runPatrol(providerId: string, signal?: AbortSignal): Promise<PatrolSummary> {
  const payload = await adminRequest(`/providers/${encodeURIComponent(providerId)}/patrol/run`, {
    method: 'POST',
    signal,
  });
  const data = (unwrapData<unknown>(payload) ?? {}) as Record<string, unknown>;
  return normalizePatrolSummary(data.summary);
}
