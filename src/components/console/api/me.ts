import { buildStatsQuery, normalizeCapabilityFilter } from '@/components/console/log-query';
import {
  ROUTE_CATALOG_PROVIDER,
  STATS_RANGES,
  type ApiKeyCreated,
  type ApiKeyPublic,
  type MyLogsQuery,
  type MyModelKind,
  type MyModelPublic,
  type RequestLogPublic,
  type StatsPayload,
  type StatsRange,
  type UserSessionPublic,
} from '@/components/console/types';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';
import { ApiError, meRequest, unwrapData, unwrapList } from './transport';

/**
 * C-ME-KEYS-WIRE / C-ME-API: the self-service scope - what a signed-in account may do to
 * and read about itself.
 *
 * Same transport, envelopes and 401 policy as the administrator surface, only the prefix
 * (`/api/me`) and the blast radius differ: every call is scoped to the caller by the
 * server, so nothing here takes a user id. An administrator is a member here too - the
 * instance-wide views stay under `./admin`.
 */

/**
 * C-ME-KEYS-WIRE: the caller's own keys, newest first.
 *
 * An administrator also sees only the keys it owns here; the instance-wide list is
 * `GET /api/admin/keys`, which is what `/console/keys` renders.
 */
export async function listMyKeys(signal?: AbortSignal): Promise<ApiKeyPublic[]> {
  const payload = await meRequest('/keys', { signal });
  return unwrapList<ApiKeyPublic>(payload).data;
}

/**
 * C-ME-KEYS-WIRE: mint a key for the caller.
 *
 * The plaintext `key` in the answer is the only copy that will ever exist, so a
 * response without it is a protocol fault (the caller would otherwise show an empty
 * "copy this now" dialog).
 */
export async function createMyKey(name: string, signal?: AbortSignal): Promise<ApiKeyCreated> {
  const payload = await meRequest('/keys', { method: 'POST', body: { name }, signal });
  const created = unwrapData<unknown>(payload);
  if (created === null || typeof created !== 'object') throw protocolShapeError('api key');
  const record = created as Record<string, unknown>;
  if (typeof record.key !== 'string' || record.key.length === 0) {
    throw new ApiError('The server created the key but did not return it.', 0, 'protocol');
  }
  if (typeof record.id !== 'string' || typeof record.keyPrefix !== 'string') {
    throw protocolShapeError('api key');
  }
  return created as ApiKeyCreated;
}

/**
 * C-ME-KEYS-WIRE: revoke one of the caller's own keys.
 *
 * A key of somebody else and a key that does not exist are both a 404 (C-OWNERSHIP),
 * so the error message a caller can render never distinguishes the two.
 */
export async function revokeMyKey(id: string, signal?: AbortSignal): Promise<void> {
  const payload = await meRequest(`/keys/${encodeURIComponent(id)}`, { method: 'DELETE', signal });
  const data = unwrapData<unknown>(payload);
  if (data === null || typeof data !== 'object' || (data as { ok?: unknown }).ok !== true) {
    throw new ApiError('The server did not confirm the revocation.', 0, 'protocol');
  }
}

/**
 * C-ME-API: the usage window the endpoint serves. The client applies the server's own
 * fallback (`7d`) before building the URL, so a wrong value can never turn into a silently
 * empty chart.
 */
function normalizeUsageRange(range: StatsRange): StatsRange {
  return (STATS_RANGES as readonly string[]).includes(range) ? range : '7d';
}

/** C-ME-API: `GET /api/me/usage?range=` - the caller's own traffic only. */
export async function getMyUsage(
  range: StatsRange,
  signal?: AbortSignal,
): Promise<StatsPayload> {
  const payload = await meRequest(`/usage${buildStatsQuery(normalizeUsageRange(range))}`, {
    signal,
  });
  return unwrapData<StatsPayload>(payload);
}

/** Largest page `GET /api/me/logs` accepts (C-ME-API); the server clamps to it too. */
const MY_LOG_MAX_LIMIT = 200;

/** Largest `status` the endpoint's own parser accepts (`^\d{1,3}$` -> 0..999). */
const MY_LOG_STATUS_MAX = 999;

/**
 * Coerce a requested page size into `1..MY_LOG_MAX_LIMIT`, or `null` for "send nothing".
 * A zero/negative/`NaN` page size is not something an operator can mean, so the server
 * default applies instead of a `limit=1` page that hides the rows they expected.
 */
function normalizeMyLogLimit(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
  return Math.min(Math.trunc(value), MY_LOG_MAX_LIMIT);
}

/**
 * C-ME-API: the `status` filter as the endpoint accepts it (`0..999`).
 *
 * The bound is the *endpoint's* parser, not the console's select list of well-known codes: a
 * narrower range would drop a filter the server would happily match (a `0` written by a request
 * that never got an answer, a `600` from a misbehaving upstream) and answer with an unfiltered
 * page instead. A non-integer cannot be an HTTP status at all, so it is dropped.
 */
function normalizeMyLogStatus(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < 0 || value > MY_LOG_STATUS_MAX) return null;
  return value;
}

/**
 * C-ME-API: the `model` filter, deliberately **without** a client-side length cap.
 *
 * The endpoint owns the budget (200 characters, exactly what the relay stores) and rejects a
 * longer filter with a readable `400`; slicing here - the shared administrator helper caps at
 * 128 - would rewrite a 129..200 character model name into an exact match no stored row can
 * satisfy: an empty table, no error, no hint that the filter changed. Control characters are
 * still stripped because they must never reach a URL.
 */
function normalizeMyLogModel(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

/**
 * Build the `GET /api/me/logs` query string (leading `?`, or `''`).
 *
 * Parameter names are exactly `limit`, `cursor`, `status`, `model`; anything absent, blank or
 * meaningless is left out instead of being sent empty, so a URL never carries `status=` or
 * `model=`. The administrator logs screen keeps its own narrower caps in `log-query.ts`.
 */
function buildMyLogsQuery(input: MyLogsQuery = {}): string {
  const params = new URLSearchParams();
  const limit = normalizeMyLogLimit(input.limit);
  if (limit !== null) params.set('limit', String(limit));
  const cursor = typeof input.cursor === 'string' ? input.cursor.trim() : '';
  if (cursor.length > 0) params.set('cursor', cursor);
  const status = normalizeMyLogStatus(input.status);
  if (status !== null) params.set('status', String(status));
  const model = normalizeMyLogModel(input.model);
  if (model.length > 0) params.set('model', model);
  const capability = normalizeCapabilityFilter(input.capability);
  if (capability.length > 0) params.set('capability', capability);
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

/**
 * An HTTP status the ledger can print: an integer in the endpoint's own `0..999` band.
 *
 * Anything else becomes `0`, which is the value this table already uses for "the request never
 * got an answer": `RequestLogPublic.status` is a number, so a badge cannot hold `null`, and a
 * drifted row has to render something the operator can still read.
 */
function readStatusCode(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return 0;
  return value >= 0 && value <= MY_LOG_STATUS_MAX ? value : 0;
}

/**
 * One `RequestLogPublic` row (C-ME-API).
 *
 * `id` is what `mergeLogPages` merges on and what React keys a row by, so a row without one is a
 * protocol fault instead of a nameless line in the table: the page fails with
 * `ApiError(kind:'protocol')` and the panel shows its error state - the same rule `getMyModels`
 * and `listMySessions` apply, one step stricter because a list entry nobody can key is worse than
 * a retry. Every other field is coerced to the type the table formats (`0` for a
 * status or latency, `null`/`''` for optional text), so a drifted payload renders a placeholder
 * instead of `NaN`/`undefined` inside a status badge.
 */
function normalizeMyLogRow(raw: unknown): RequestLogPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('request log');
  const record = raw as Record<string, unknown>;
  const protocol = record.protocol;
  if (protocol !== 'anthropic' && protocol !== 'openai' && protocol !== 'media') {
    throw protocolShapeError('request log');
  }
  const capability = readOptionalText(record.capability);
  return {
    id: readIdentifier(record.id, 'request log'),
    createdAt: readOptionalText(record.createdAt) ?? '',
    protocol,
    path: readOptionalText(record.path) ?? '',
    model: readOptionalText(record.model),
    upstream: readOptionalText(record.upstream),
    status: readStatusCode(record.status),
    latencyMs: readCount(record.latencyMs),
    inputTokens: readOptionalCount(record.inputTokens),
    outputTokens: readOptionalCount(record.outputTokens),
    apiKeyId: readOptionalText(record.apiKeyId),
    error: readOptionalText(record.error),
    stream: record.stream === true,
    // A media row says which capability it was; a relay row keeps exactly the shape it had.
    ...(capability === null
      ? {}
      : {
          capability,
          jobId: readOptionalText(record.jobId),
          assetId: readOptionalText(record.assetId),
        }),
  };
}

/** C-ME-API: `GET /api/me/logs` - one keyset page of the caller's own requests. */
export async function getMyLogs(
  query: MyLogsQuery = {},
  signal?: AbortSignal,
): Promise<{ data: RequestLogPublic[]; nextCursor: string | null }> {
  const payload = await meRequest(`/logs${buildMyLogsQuery(query)}`, { signal });
  const page = unwrapList<unknown>(payload);
  return { data: page.data.map(normalizeMyLogRow), nextCursor: page.nextCursor };
}

/**
 * C-ME-MODELS: the kind of a member model row, or `undefined` for a plain entry.
 *
 * `upstream` is the meaning of an absent field, so it is reported as absent instead of being
 * written out: emitting it would change the shape of every existing row for a value that
 * says nothing, which is exactly the change C-ME-MODELS avoided by making the field
 * optional. A route is marked positively - by the published `kind`, or by the catalog
 * `provider` label the same row carries (the second signal, so a server that predates the
 * field still marks its routes).
 */
function normalizeMyModelKind(value: unknown, provider: string | null): MyModelKind | undefined {
  if (value === 'route' || value === 'upstream') return value === 'route' ? 'route' : undefined;
  return provider === ROUTE_CATALOG_PROVIDER ? 'route' : undefined;
}

/** One `MyModelPublic`; a row without a usable `modelId` is unusable, so it is refused. */
function normalizeMyModel(raw: unknown): MyModelPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('model');
  const record = raw as Record<string, unknown>;
  const provider = readOptionalText(record.provider);
  const kind = normalizeMyModelKind(record.kind, provider);
  return {
    modelId: readIdentifier(record.modelId, 'model'),
    displayName: readOptionalText(record.displayName),
    provider,
    note: readOptionalText(record.note),
    /*
     * Only a route states a kind. A plain row keeps exactly the four fields it always had,
     * because `upstream` is what an absent field already means (C-ME-MODELS) - writing the
     * key with an `undefined` value would still add it to `Object.keys` for every consumer.
     */
    ...(kind === undefined ? {} : { kind }),
  };
}

/**
 * C-ME-API: `GET /api/me/models` - the models the caller's plan unlocks.
 *
 * Blank metadata is normalised to `null` so a panel can fall back to `modelId` without
 * rendering an empty label, and a row without an id fails loudly instead of producing a
 * list entry nobody can select.
 */
export async function getMyModels(signal?: AbortSignal): Promise<MyModelPublic[]> {
  const payload = await meRequest('/models', { signal });
  return unwrapList<unknown>(payload).data.map(normalizeMyModel);
}

/**
 * One device session of the caller.
 *
 * `current` is coerced to a boolean rather than trusted: it drives the "this device" badge and the
 * disabled state of the revoke button. Only a literal `true` marks the session this console is
 * holding; a missing or non-boolean value is reported as "not this device", which is the one drift
 * that could enable revoking the caller's own session - accepted because `GET /api/me/sessions`
 * always publishes a boolean (C-ME-API), a wrong badge is recoverable, and inventing `true` would
 * disable the button instead.
 */
function normalizeMySession(raw: unknown): UserSessionPublic {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError('session');
  const record = raw as Record<string, unknown>;
  return {
    id: readIdentifier(record.id, 'session'),
    createdAt: readOptionalText(record.createdAt) ?? '',
    lastSeenAt: readOptionalText(record.lastSeenAt) ?? '',
    expiresAt: readOptionalText(record.expiresAt) ?? '',
    userAgent: readOptionalText(record.userAgent),
    ip: readOptionalText(record.ip),
    current: record.current === true,
  };
}

/** C-ME-API: `GET /api/me/sessions` - the caller's own devices, current one included. */
export async function listMySessions(signal?: AbortSignal): Promise<UserSessionPublic[]> {
  const payload = await meRequest('/sessions', { signal });
  return unwrapList<unknown>(payload).data.map(normalizeMySession);
}

/**
 * C-ME-API: `DELETE /api/me/sessions/[id]` - sign one of the caller's devices out.
 *
 * A session of somebody else and a session that no longer exists are both a 404, so the error a
 * caller renders never distinguishes the two; a repeat delete of an already revoked session is a
 * 200 with `{ok:true}` and therefore resolves.
 */
export async function revokeMySession(id: string): Promise<void> {
  const payload = await meRequest(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = unwrapData<unknown>(payload);
  if (data === null || typeof data !== 'object' || (data as { ok?: unknown }).ok !== true) {
    throw new ApiError('The server did not confirm the revocation.', 0, 'protocol');
  }
}
