import { newId } from '@/lib/crypto';
import { recordPlanTokens } from '@/lib/billing/token-metering';
import { execute, queryAll, queryOne } from '@/lib/db';
import type { Protocol, RequestLogProtocol, RequestLogPublic } from '@/lib/types';
import { finishTrace } from '@/lib/trace/registry';

const MODEL_MAX_LENGTH = 200;
const PATH_MAX_LENGTH = 300;
const ERROR_MAX_LENGTH = 1000;
/**
 * Defensive cap only: the media plane already redacts and shortens the sentence (300 chars), so
 * this fires on nothing the media plane writes today - it is here so a future caller cannot turn
 * a diagnostic column into a stack-trace dump.
 */
const ERROR_DETAIL_MAX_LENGTH = 500;
const UPSTREAM_MAX_LENGTH = 200;
/** `model_routes.id` is a 32 hex id; the cap keeps a caller from storing a novel. */
const ROUTE_ID_MAX_LENGTH = 64;
/** `agent_applied` is a short code such as `r1g2m3`; the cap keeps a caller from storing a novel. */
const AGENT_APPLIED_MAX_LENGTH = 64;
export const DEFAULT_LOG_LIMIT = 50;
export const MAX_LOG_LIMIT = 200;

export interface RequestLogInput {
  protocol: RequestLogProtocol;
  path: string;
  model?: string | null;
  upstream?: string | null;
  status: number;
  latencyMs: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  apiKeyId?: string | null;
  error?: string | null;
  /**
   * The operator sentence behind `error`, as the media plane words it: an answered call leads
   * with `HTTP <status>:`, one that got no answer with `no HTTP answer:`. Left out, the column
   * stays NULL, which is how a reader tells "nothing recorded" from "recorded empty".
   */
  errorDetail?: string | null;
  stream?: boolean;
  createdAt?: number;
  id?: string;
  /**
   * C-RELAY-LOG: the route this request was routed through, if any.
   *
   * All four routing fields are optional and additive, so every pre-routing caller keeps
   * writing exactly the row it wrote before and every pre-routing row reads back as
   * unrouted. A caller that does not report them leaves the columns NULL; the relay
   * always reports all four (see `draftFor`).
   */
  routeId?: string | null;
  /** The public model name the client asked for (`route.publicModelId`). */
  routeModel?: string | null;
  /** The real upstream model the winning target was called with. */
  upstreamModel?: string | null;
  /** How many upstream targets were tried; the relay always passes it (1 or more). */
  attempts?: number;
  /** Pool credential that served (or last tried) the request; `null` before pools. */
  credentialId?: string | null;
  /** Upstream calls the pool made for this request (key rotations included). */
  credentialAttempts?: number | null;
  /** C-EGRESS: airport and node that carried the call; `null` on a direct call. */
  egressAirportId?: string | null;
  egressNodeId?: string | null;
  /** Node *name* only - the node's address never reaches a log row on purpose. */
  egressNodeName?: string | null;
  /** Node attempts this request spent (1 or more when a node carried it). */
  egressAttempts?: number | null;
  /**
   * Media capability plane columns. They stay `null` on a relay row, which is exactly how
   * a reader tells the two kinds of row apart.
   */
  capability?: string | null;
  capabilityProviderId?: string | null;
  jobId?: string | null;
  assetId?: string | null;
  /** The account the call was made for (a session call has no `apiKeyId`). */
  userId?: string | null;
  /**
   * Quota units the call finally consumed (a refunded failure is 0). Left out, the column
   * stays NULL, which is how a reader tells "not reported" from "nothing consumed".
   */
  capabilityUnits?: number | null;
  /** Agent layer augmentations this request carried (`r1g2m3`); left out = none. */
  agentApplied?: string | null;
  /**
   * C-TRACE: the forensic trace of this request. Left out (or `null`) the column stays
   * NULL, which the console reads as "not captured" - never as "nothing happened".
   */
  traceId?: string | null;
}

export interface RequestLogRow {
  id: string;
  created_at: number;
  protocol: RequestLogProtocol;
  path: string;
  model: string | null;
  upstream: string | null;
  status: number;
  latency_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
  api_key_id: string | null;
  error: string | null;
  /** Media plane: the sentence behind `error`; `null` for rows written before the column. */
  error_detail?: string | null;
  stream: number;
  /** C-RELAY-LOG columns; `null` for rows written before routing existed. */
  route_id: string | null;
  route_model: string | null;
  upstream_model: string | null;
  attempts: number | null;
  /** Pool columns; `null` for rows written before credential pools existed. */
  credential_id?: string | null;
  credential_attempts?: number | null;
  /** C-EGRESS columns; `null` for rows written before the feature or by a direct call. */
  egress_airport_id?: string | null;
  egress_node_id?: string | null;
  egress_node_name?: string | null;
  egress_attempts?: number | null;
  /** Agent layer: augmentations this request carried (`r1g2m3`); `null` = none. */
  agent_applied?: string | null;
  /** C-TRACE: the trace id of this request; `null` when the request was not captured. */
  trace_id?: string | null;
  /** Media plane columns; `null` for relay rows and for rows older than the plane. */
  capability?: string | null;
  capability_provider_id?: string | null;
  job_id?: string | null;
  asset_id?: string | null;
  user_id?: string | null;
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function optionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (cleaned.length === 0) return null;
  return clip(cleaned, max);
}

function optionalTokenCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.trunc(value);
  return null;
}

/**
 * C-RELAY-LOG: how many upstream targets one request burned.
 *
 * Stored exactly as the caller reports it: the writer never invents a routing value, so
 * a row that was not written by the relay reads back as "no routing information" instead
 * of claiming a single attempt. The relay itself always passes an explicit count
 * (`draftFor` seeds 1, the routed path passes the real number), so every relay-written
 * row carries one.
 */
function attemptsOrNull(value: unknown): number | null {
  return optionalTokenCount(value);
}

/** Persist one proxied request. Returns the row id. */
export function insertRequestLog(input: RequestLogInput): string {
  const id = input.id ?? newId();
  const createdAt = input.createdAt ?? Date.now();
  execute(
    `INSERT INTO request_logs
      (id, created_at, protocol, path, model, upstream, status, latency_ms, input_tokens,
       output_tokens, api_key_id, error, stream, route_id, route_model, upstream_model, attempts,
       credential_id, credential_attempts,
       egress_airport_id, egress_node_id, egress_node_name, egress_attempts,
       capability, capability_provider_id, job_id, asset_id, user_id, capability_units,
       agent_applied, error_detail, trace_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      Math.trunc(createdAt),
      input.protocol,
      clip(input.path, PATH_MAX_LENGTH),
      optionalText(input.model, MODEL_MAX_LENGTH),
      optionalText(input.upstream, UPSTREAM_MAX_LENGTH),
      Math.trunc(input.status),
      Math.max(0, Math.trunc(input.latencyMs)),
      optionalTokenCount(input.inputTokens),
      optionalTokenCount(input.outputTokens),
      input.apiKeyId ?? null,
      optionalText(input.error, ERROR_MAX_LENGTH),
      input.stream ? 1 : 0,
      optionalText(input.routeId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.routeModel, MODEL_MAX_LENGTH),
      optionalText(input.upstreamModel, UPSTREAM_MAX_LENGTH),
      attemptsOrNull(input.attempts),
      optionalText(input.credentialId, ROUTE_ID_MAX_LENGTH),
      attemptsOrNull(input.credentialAttempts),
      optionalText(input.egressAirportId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.egressNodeId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.egressNodeName, MODEL_MAX_LENGTH),
      attemptsOrNull(input.egressAttempts),
      optionalText(input.capability, ROUTE_ID_MAX_LENGTH),
      optionalText(input.capabilityProviderId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.jobId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.assetId, ROUTE_ID_MAX_LENGTH),
      optionalText(input.userId, ROUTE_ID_MAX_LENGTH),
      optionalTokenCount(input.capabilityUnits),
      optionalText(input.agentApplied, AGENT_APPLIED_MAX_LENGTH),
      optionalText(input.errorDetail, ERROR_DETAIL_MAX_LENGTH),
      // The trace id is a 32-hex value we minted ourselves: no clip, no normalisation.
      input.traceId ?? null,
    ],
  );
  return id;
}

/**
 * C-RELAY-LOG: the routing columns a routed log row adds to the DTO.
 *
 * Optional on purpose, in both directions. A row written before routing existed - or by
 * anything that is not the relay - has no routing information, and its DTO keeps exactly
 * the fields it always had (`routeId` and friends are then absent rather than `null`), so
 * no pre-existing consumer sees a new key it does not understand. A routed row carries
 * all four, `attempts` included, so the console can render the pool member behind it.
 */
export interface RequestLogRouteFields {
  routeId?: string | null;
  routeModel?: string | null;
  upstreamModel?: string | null;
  attempts?: number | null;
}

/**
 * Pool columns, admin console only: which stored key served the call. Never part of the
 * member DTO - a member has no business knowing which upstream account was used.
 */
export interface RequestLogCredentialFields {
  credentialId?: string | null;
  /** Label of the key; `null` when it was deleted after serving the request. */
  credentialLabel?: string | null;
  credentialAttempts?: number | null;
}

/** A log row as the admin/member log endpoints return it, routing columns included. */
/**
 * Egress columns, admin console only.
 *
 * The node's address is never stored or returned - only which airport and which node
 * carried the call - because a log row must not become a map of the egress topology.
 */
export interface RequestLogEgressFields {
  egressAirportId?: string | null;
  egressNodeId?: string | null;
  egressNodeName?: string | null;
  egressAttempts?: number | null;
}

/**
 * Media diagnosis column, admin console only.
 *
 * `error` is a stable code on purpose (log filters and the documented code table depend on
 * it), so the sentence behind it - `no HTTP answer: fetch failed: connect ETIMEDOUT
 * <ip>:443` - lives in `error_detail`. It names internal addresses and the operator's own
 * upstream topology, so the member DTO never carries it: it is attached by `listRequestLogs`
 * on the same gate as the credential and egress fields.
 *
 * Absent (not `null`) on a row that recorded no sentence, so a consumer can tell "nothing was
 * written" from "written empty" without gaining a new key on every relay row.
 */
export interface RequestLogDiagnosticFields {
  errorDetail?: string;
}

/**
 * C-TRACE: the trace id an administrator can open - admin console only.
 *
 * Absent (not `null`) when the request was not captured, exactly like the diagnostic
 * sentence above: a list row must not grow a key on every pre-trace request, and AC-1
 * spells out that "no trace" is a missing field rather than the string "null".
 */
export interface RequestLogTraceFields {
  traceId?: string;
  /**
   * Member view (AC-20): evidence exists for this request. Never an id, never a fragment.
   *
   * Derived from `trace_id IS NOT NULL`; carrying any part of the id would let a member
   * enumerate `/api/admin/traces/**` through their own log list.
   */
  traceAvailable?: boolean;
}

export type RequestLogDetail = RequestLogPublic &
  RequestLogRouteFields &
  RequestLogCredentialFields &
  RequestLogEgressFields &
  RequestLogDiagnosticFields &
  RequestLogTraceFields;

function toPublic(row: RequestLogRow): RequestLogDetail {
  const entry: RequestLogDetail = {
    id: row.id,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    protocol: row.protocol,
    path: row.path,
    model: row.model,
    upstream: row.upstream,
    status: Number(row.status),
    latencyMs: Number(row.latency_ms),
    inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
    apiKeyId: row.api_key_id,
    error: row.error,
    stream: Number(row.stream) === 1,
  };
  if (row.agent_applied) entry.agentApplied = row.agent_applied;
  if (row.capability) {
    entry.capability = row.capability;
    entry.userId = row.user_id ?? null;
    entry.jobId = row.job_id ?? null;
    entry.assetId = row.asset_id ?? null;
  }
  if (row.route_id === null || row.route_id === undefined) return entry;
  entry.routeId = row.route_id;
  entry.routeModel = row.route_model ?? null;
  entry.upstreamModel = row.upstream_model ?? null;
  entry.attempts =
    row.attempts === null || row.attempts === undefined ? null : Number(row.attempts);
  return entry;
}

export interface ListLogsOptions {
  limit?: number | string | null;
  cursor?: string | null;
  status?: number | string | null;
  model?: string | null;
  /** Opt-in prefix match for `model` (C-ME-API); `model` alone stays exact. */
  modelPrefix?: string | null;
  /** Opt-in substring match for `model` (C-ME-API); `model` alone stays exact. */
  modelContains?: string | null;
  /** C-TRACE: only the row that owns this trace (admin console). */
  traceId?: string | null;
  /** Admin only: attach the pool credential and egress columns to each row. */
  includeCredentials?: boolean;
  /** Admin only: only rows that left through this airport. */
  egressAirportId?: string | null;
  /** Admin only: only rows that left through this node. */
  egressNodeId?: string | null;
  protocol?: string | null;
  path?: string | null;
  apiKeyId?: string | null;
  /**
   * Member view only: attach `traceAvailable` to each row.
   *
   * A single boolean derived from `trace_id IS NOT NULL`, so the member page can say "the
   * full evidence of this request is visible to an administrator only" without ever handing
   * over the id - no prefix, no fragment, nothing enumerable (AC-20).
   */
  includeTraceAvailability?: boolean;
  /**
   * C-ME-API owner scope: only rows whose `api_key_id` is one of these ids.
   *
   * `undefined`/`null` means "no scope" and leaves the generated SQL exactly as it was
   * before this option existed, which is what every pre-C-ME-API caller passes. An
   * **empty array** is a real scope that matches nothing: it must never degrade into
   * an unconstrained query (leak) or into `IN ()` (syntax error).
   */
  apiKeyIds?: readonly string[] | null;
  /** Only rows of this media capability (`ai_image`, ...). */
  capability?: string | null;
  /** Only rows logged for this account (media rows carry one even without an API key). */
  userId?: string | null;
  /**
   * Member scope: widen `apiKeyIds` with "or logged for me". A cookie-authenticated media
   * call has no API key, so without this a member could not see their own Studio usage.
   */
  ownerUserId?: string | null;
}

/** Longest accepted `model` filter; mirrors the budget `insertRequestLog` stores. */
export const MAX_MODEL_FILTER_LENGTH = MODEL_MAX_LENGTH;

/** Identifier interpolated into SQL by {@link buildApiKeyScopeFilter}. */
const SQL_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;

/** The SQL fragment and bound values one owner scope contributes to a `WHERE`. */
export interface ApiKeyScopeFilter {
  /** `null` = no scope was requested; `'1 = 0'` = a scope that matches nothing. */
  condition: string | null;
  params: string[];
}

/**
 * C-ME-API: turn an owner key-id set into a parameterised `api_key_id IN (...)` filter.
 *
 * Two properties matter and are the reason this is a shared helper instead of an
 * inline string per query:
 *  - **no scope requested** (`undefined`/`null`) yields `condition: null`, so callers
 *    can keep their pre-scope SQL untouched;
 *  - **empty scope** yields `1 = 0`, which matches nothing on purpose: `IN ()` is a
 *    syntax error and dropping the clause altogether would return every account's
 *    rows to a member that owns no key.
 *
 * @param column the identifier to compare (`api_key_id`, or `l.api_key_id` when the
 *   query joins `api_keys`). Never request input: it comes from the caller's source.
 * @throws Error when `column` is not a plain (optionally qualified) SQL identifier -
 *   the interpolation guard that keeps this helper from becoming an injection point.
 */
export function buildApiKeyScopeFilter(
  column: string,
  apiKeyIds: readonly string[] | null | undefined,
): ApiKeyScopeFilter {
  if (apiKeyIds === undefined || apiKeyIds === null) return { condition: null, params: [] };
  if (!SQL_IDENTIFIER_PATTERN.test(column)) {
    throw new Error(`buildApiKeyScopeFilter: unusable column identifier "${column}"`);
  }
  const ids = Array.from(
    new Set(apiKeyIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
  );
  if (ids.length === 0) return { condition: '1 = 0', params: [] };
  const placeholders = ids.map(() => '?').join(', ');
  return { condition: `${column} IN (${placeholders})`, params: ids };
}

/**
 * The member's view of the log: their keys' rows, plus rows logged for their account.
 *
 * Without `ownerUserId` this is exactly {@link buildApiKeyScopeFilter}, so every earlier
 * caller keeps its SQL. With it, the key scope is widened by `OR user_id = ?`; the empty-set
 * rule still holds because `1 = 0 OR user_id = ?` matches only the account's own rows.
 */
export function buildOwnerScopeFilter(
  apiKeyIds: readonly string[] | null | undefined,
  ownerUserId: string | null | undefined,
): ApiKeyScopeFilter {
  const byKey = buildApiKeyScopeFilter('api_key_id', apiKeyIds);
  if (!ownerUserId) return byKey;
  if (byKey.condition === null) return { condition: 'user_id = ?', params: [ownerUserId] };
  return {
    condition: `(${byKey.condition} OR user_id = ?)`,
    params: [...byKey.params, ownerUserId],
  };
}

/**
 * Escape the LIKE wildcards of a search term so it is matched literally.
 *
 * Without this a `model` filter of `100%` would match every model name and `_` would
 * match any single character, turning a filter into a wildcard query.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export interface ListLogsResult {
  data: RequestLogDetail[];
  nextCursor: string | null;
}

export function parseLogLimit(value: ListLogsOptions['limit']): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LOG_LIMIT;
  return Math.min(Math.trunc(parsed), MAX_LOG_LIMIT);
}

export function encodeCursor(row: { created_at: number; id: string }): string {
  return `${Number(row.created_at)}|${row.id}`;
}

export function parseCursor(cursor: string | null | undefined): { createdAt: number; id: string } | null {
  if (typeof cursor !== 'string' || cursor.length === 0) return null;
  const separator = cursor.indexOf('|');
  if (separator <= 0) return null;
  const createdAt = Number.parseInt(cursor.slice(0, separator), 10);
  const id = cursor.slice(separator + 1);
  if (!Number.isFinite(createdAt) || id.length === 0) return null;
  return { createdAt, id };
}

/**
 * Keyset paginated log listing (C8). `nextCursor` is `<created_at>|<id>`.
 *
 * C-ME-API added the optional `apiKeyIds` / `modelPrefix` / `modelContains` filters.
 * All three default to "absent", and an absent filter contributes neither a condition
 * nor a bound value, so a pre-C-ME-API call produces the same SQL and the same page it
 * always did.
 *
 * `model` alone stays an **exact** match (the behaviour every existing caller relies
 * on); `modelPrefix` / `modelContains` are the opt-in loose modes and are matched with
 * escaped `LIKE` patterns, never with string concatenation.
 */
export function listRequestLogs(options: ListLogsOptions = {}): ListLogsResult {
  const limit = parseLogLimit(options.limit);
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  const cursor = parseCursor(options.cursor);
  if (cursor) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }

  if (options.status !== undefined && options.status !== null && String(options.status).trim() !== '') {
    const status = Number.parseInt(String(options.status), 10);
    if (Number.isFinite(status)) {
      conditions.push('status = ?');
      params.push(status);
    }
  }

  if (options.model) {
    conditions.push('model = ?');
    params.push(options.model);
  }

  if (options.modelPrefix) {
    conditions.push("model LIKE ? ESCAPE '\\'");
    params.push(`${escapeLikePattern(options.modelPrefix)}%`);
  }

  if (options.modelContains) {
    conditions.push("model LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLikePattern(options.modelContains)}%`);
  }

  if (options.protocol) {
    conditions.push('protocol = ?');
    params.push(options.protocol);
  }

  if (options.path) {
    conditions.push('path = ?');
    params.push(options.path);
  }

  if (options.apiKeyId) {
    conditions.push('api_key_id = ?');
    params.push(options.apiKeyId);
  }

  if (options.egressAirportId) {
    conditions.push('egress_airport_id = ?');
    params.push(options.egressAirportId);
  }

  if (options.egressNodeId) {
    conditions.push('egress_node_id = ?');
    params.push(options.egressNodeId);
  }

  if (options.capability) {
    conditions.push('capability = ?');
    params.push(options.capability);
  }

  if (options.userId) {
    conditions.push('user_id = ?');
    params.push(options.userId);
  }

  if (options.traceId) {
    conditions.push('trace_id = ?');
    params.push(options.traceId);
  }

  const scope = buildOwnerScopeFilter(options.apiKeyIds, options.ownerUserId);
  if (scope.condition) {
    conditions.push(scope.condition);
    params.push(...scope.params);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll<RequestLogRow>(
    `SELECT * FROM request_logs ${where} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const data = page.map(toPublic);
  if (options.includeCredentials) {
    attachCredentialFields(page, data);
    attachEgressFields(page, data);
    attachDiagnosticFields(page, data);
    attachTraceFields(page, data);
  }
  if (options.includeTraceAvailability) {
    attachTraceAvailability(page, data);
  }
  return {
    data,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

/** Add `credentialId` / `credentialLabel` / `credentialAttempts` to admin log rows. */
function attachCredentialFields(rows: RequestLogRow[], details: RequestLogDetail[]): void {
  const ids = Array.from(
    new Set(rows.map((row) => row.credential_id).filter((id): id is string => Boolean(id))),
  );
  const labels = new Map<string, string>();
  if (ids.length > 0) {
    const marks = ids.map(() => '?').join(', ');
    const found = queryAll<{ id: string; label: string }>(
      `SELECT id, label FROM provider_credentials WHERE id IN (${marks})`,
      ids,
    );
    for (const entry of found) labels.set(entry.id, entry.label);
  }
  rows.forEach((row, index) => {
    const detail = details[index];
    if (!detail || !row.credential_id) return;
    detail.credentialId = row.credential_id;
    detail.credentialLabel = labels.get(row.credential_id) ?? null;
    detail.credentialAttempts =
      row.credential_attempts === null || row.credential_attempts === undefined
        ? null
        : Number(row.credential_attempts);
  });
}

/**
 * Add `errorDetail` to admin log rows that recorded one.
 *
 * Same gate as the egress and credential fields: the sentence can name the operator's upstream
 * addresses, and a member has no business reading the operator's side of a failure (the member
 * DTO keeps `error`, which is an enumerable code).
 */
function attachDiagnosticFields(rows: RequestLogRow[], details: RequestLogDetail[]): void {
  rows.forEach((row, index) => {
    const detail = details[index];
    if (!detail || !row.error_detail) return;
    detail.errorDetail = row.error_detail;
  });
}

/**
 * Add `traceId` to admin log rows that have one (AC-1).
 *
 * Same gate as the credential and egress columns: a member never learns that a forensic
 * trail exists for their request (spec §9.2), and a row without a trace does not gain the
 * key at all, which is how the console tells "not captured" from "captured empty".
 */
function attachTraceFields(rows: RequestLogRow[], details: RequestLogDetail[]): void {
  rows.forEach((row, index) => {
    const detail = details[index];
    if (!detail || !row.trace_id) return;
    detail.traceId = row.trace_id;
  });
}

/** Add the egress columns to admin log rows; a member DTO never learns the topology. */
function attachEgressFields(rows: RequestLogRow[], details: RequestLogDetail[]): void {
  rows.forEach((row, index) => {
    const detail = details[index];
    if (!detail) return;
    detail.egressAirportId = row.egress_airport_id ?? null;
    detail.egressNodeId = row.egress_node_id ?? null;
    detail.egressNodeName = row.egress_node_name ?? null;
    detail.egressAttempts =
      row.egress_attempts === null || row.egress_attempts === undefined
        ? null
        : Number(row.egress_attempts);
  });
}

/**
 * C-TRACE: one log row by id, with the admin columns attached.
 *
 * Behind `GET /api/admin/logs/{id}/trace`, which exists because the list page cannot answer
 * for a row it never listed (a bookmarked id, a console left open across a write). Returns
 * `null` for an unknown id rather than throwing.
 */
export function getRequestLog(id: string): RequestLogDetail | null {
  const row = queryOne<RequestLogRow>('SELECT * FROM request_logs WHERE id = ?', [id]);
  if (!row) return null;
  const detail = toPublic(row);
  const rows = [row];
  const details = [detail];
  attachCredentialFields(rows, details);
  attachEgressFields(rows, details);
  attachDiagnosticFields(rows, details);
  attachTraceFields(rows, details);
  return detail;
}

/**
 * Add the member-side `traceAvailable` boolean (AC-20).
 *
 * Deliberately a boolean and nothing else: the member learns *that* evidence exists, never
 * which trace it belongs to. Carrying any part of the id would turn this flag into an
 * enumeration oracle for `/api/admin/traces/**`.
 */
function attachTraceAvailability(rows: RequestLogRow[], details: RequestLogDetail[]): void {
  rows.forEach((row, index) => {
    const detail = details[index];
    if (!detail) return;
    detail.traceAvailable = Boolean(row.trace_id);
  });
}

/** Number of logged requests since a timestamp - the authoritative `totals.requests`. */
export function countRequestLogsSince(sinceMs: number): number {
  const row = queryOne<{ requests: number }>(
    'SELECT COUNT(*) AS requests FROM request_logs WHERE created_at >= ?',
    [sinceMs],
  );
  return row ? Number(row.requests) : 0;
}

/* ------------------------------------------------------------------ *
 * The relay's log draft.
 *
 * `relay()` mutates one of these while the bytes flow (latency, tokens and the
 * error are only known at flush) and hands it to `persistLog` exactly once, so the
 * row shape and the writer live together here.
 * ------------------------------------------------------------------ */

/**
 * C-RELAY-LOG: the log row the relay fills in while a request is in flight.
 *
 * Declared here rather than next to the relay because it *is* a `request_logs` row:
 * the plain path fills the routing fields with nothing, the routed path fills all four.
 */
export interface RelayLogDraft {
  protocol: Protocol;
  path: string;
  model: string | null;
  upstream: string | null;
  status: number;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  apiKeyId: string | null;
  error: string | null;
  stream: boolean;
  /** C-RELAY-LOG: route id, public model name, real upstream model, attempts burned. */
  routeId?: string | null;
  routeModel?: string | null;
  upstreamModel?: string | null;
  attempts?: number;
  /** Pool credential that served (or last tried) the call, and the calls it took. */
  credentialId?: string | null;
  credentialAttempts?: number | null;
  /** C-EGRESS: which airport/node carried the call; all `null` on a direct call. */
  egressAirportId?: string | null;
  egressNodeId?: string | null;
  egressNodeName?: string | null;
  egressAttempts?: number | null;
  /** Agent layer augmentations this request carried; `null`/absent = none. */
  agentApplied?: string | null;
  /** C-TRACE: the forensic trace of this request; `null`/absent = not captured. */
  traceId?: string | null;
}


/** The per-request part of a log row; `draftFor` supplies the rest. */
export interface RelayLogBase {
  protocol: Protocol;
  path: string;
  model: string | null;
  apiKeyId: string | null;
  stream: boolean;
  credentialId?: string | null;
  credentialAttempts?: number | null;
  egressAirportId?: string | null;
  egressNodeId?: string | null;
  egressNodeName?: string | null;
  egressAttempts?: number | null;
  /** Agent layer augmentations this request carried; `null`/absent = none. */
  agentApplied?: string | null;
  /**
   * C-TRACE: the trace this request is captured under.
   *
   * On the *base* on purpose: `draftFor()` spreads it into every draft, so all 18 log
   * call sites carry the trace without being touched (spec §5.1).
   */
  traceId?: string | null;
}

/**
 * A log draft with every field the call does not override filled in.
 *
 * `attempts` starts at 1 - the number of upstream calls the plain path makes - so a
 * relay-written row always states how many targets were burned instead of leaving the
 * column empty.
 */
export function draftFor(base: RelayLogBase, patch: Partial<RelayLogDraft>): RelayLogDraft {
  return {
    upstream: null,
    status: 0,
    latencyMs: 0,
    inputTokens: null,
    outputTokens: null,
    error: null,
    attempts: 1,
    ...base,
    ...patch,
  };
}

export function persistLog(draft: RelayLogDraft): void {
  let logId: string | null = null;
  try {
    logId = insertRequestLog({
      protocol: draft.protocol,
      path: draft.path,
      model: draft.model,
      upstream: draft.upstream,
      status: draft.status,
      latencyMs: draft.latencyMs,
      inputTokens: draft.inputTokens,
      outputTokens: draft.outputTokens,
      apiKeyId: draft.apiKeyId,
      error: draft.error,
      stream: draft.stream,
      routeId: draft.routeId,
      routeModel: draft.routeModel,
      upstreamModel: draft.upstreamModel,
      attempts: draft.attempts,
      credentialId: draft.credentialId,
      credentialAttempts: draft.credentialAttempts,
      egressAirportId: draft.egressAirportId,
      egressNodeId: draft.egressNodeId,
      egressNodeName: draft.egressNodeName,
      egressAttempts: draft.egressAttempts,
      agentApplied: draft.agentApplied,
      traceId: draft.traceId ?? null,
    });
    recordPlanTokens(draft.apiKeyId, draft);
  } catch (error) {
    // Logging must never corrupt or delay the proxied response.
    console.error('[relay] unable to persist request log:', error);
  }
  // The trace is closed whether or not the row was written: evidence and the billing
  // record are independent, and the log row is the one that must never be lost (R-11).
  // This is the ONLY close-out point - all 18 `persistLog()` call sites, plain, routed
  // and every stream pump, pass through here (spec §5.7 RV-03).
  finishTrace(draft.traceId ?? null, logId);
}
