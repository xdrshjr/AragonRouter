import { gunzipSync, gzipSync } from 'node:zlib';

import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import type { TraceBodyRole, TraceCaptureMode, TraceCaptureState, TraceOutcome, TraceStage } from '@/lib/trace/limits';

/**
 * C-TRACE: everything that touches the three forensic tables.
 *
 * One rule shapes this whole module: **a trace never fails a request**. Every function here
 * either returns a value or throws to a caller that catches it inside `recorder.flush()`;
 * nothing on the request path awaits it, and nothing on the request path may be aborted by it
 * (spec §5.6 / R-11).
 */

/** One stored span, as the recorder hands it over. */
export interface TraceSpanRecord {
  seq: number;
  stage: TraceStage;
  kind: string;
  label: string;
  outcome: TraceOutcome;
  reason: string | null;
  startedAt: number;
  endedAt: number | null;
  latencyMs: number | null;
  attempt: number | null;
  providerId: string | null;
  credentialId: string | null;
  egressNodeId: string | null;
  runId: string | null;
  detail: Record<string, unknown>;
  bodyCount: number;
}

/** One stored body fragment, already redacted, hashed and possibly truncated. */
export interface TraceBodyRecord {
  seq: number;
  part: number;
  role: TraceBodyRole;
  mime: string;
  encoding: 'utf8' | 'gzip+base64';
  bytes: number;
  sha256: string;
  truncated: boolean;
  redactionHits: number;
  content: string;
  createdAt: number;
}

/** The header row of one trace. */
export interface TraceRecord {
  traceId: string;
  requestLogId: string | null;
  createdAt: number;
  completedAt: number | null;
  userId: string | null;
  apiKeyId: string | null;
  protocol: string;
  path: string;
  model: string | null;
  routeModel: string | null;
  upstreamModel: string | null;
  stream: boolean;
  status: number | null;
  captureMode: Exclude<TraceCaptureMode, 'off'>;
  captureState: TraceCaptureState;
  spanCount: number;
  agentRunCount: number;
  agentApplied: string | null;
  requestBytes: number;
  responseBytes: number;
  storedBodyBytes: number;
  truncated: boolean;
  redactionHits: number;
  redactionVersion: number;
  conversationKey: string | null;
  turn: number | null;
  expiresAt: number;
}

/** Row shape of `request_traces` as SQLite returns it. */
export interface TraceRow {
  trace_id: string;
  request_log_id: string | null;
  created_at: number;
  completed_at: number | null;
  user_id: string | null;
  api_key_id: string | null;
  protocol: string;
  path: string;
  model: string | null;
  route_model: string | null;
  upstream_model: string | null;
  stream: number;
  status: number | null;
  capture_mode: Exclude<TraceCaptureMode, 'off'>;
  capture_state: TraceCaptureState;
  span_count: number;
  agent_run_count: number;
  agent_applied: string | null;
  request_bytes: number;
  response_bytes: number;
  stored_body_bytes: number;
  truncated: number;
  redaction_hits: number;
  redaction_version: number;
  conversation_key: string | null;
  turn: number | null;
  expires_at: number;
}

/** Row shape of `request_trace_spans`. */
export interface TraceSpanRow {
  trace_id: string;
  seq: number;
  stage: TraceStage;
  kind: string;
  label: string;
  outcome: TraceOutcome;
  reason: string | null;
  started_at: number;
  ended_at: number | null;
  latency_ms: number | null;
  attempt: number | null;
  provider_id: string | null;
  credential_id: string | null;
  egress_node_id: string | null;
  run_id: string | null;
  detail_json: string;
  body_count: number;
}

/** Row shape of `request_trace_bodies`. */
export interface TraceBodyRow {
  trace_id: string;
  seq: number;
  part: number;
  role: TraceBodyRole;
  mime: string;
  encoding: 'utf8' | 'gzip+base64';
  bytes: number;
  sha256: string;
  truncated: number;
  redaction_hits: number;
  content: string;
  created_at: number;
}

/** A number that fits a SQLite integer column; `null` stays `null` instead of becoming 0. */
function intOrNull(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

/** Clamp one body's stored length to the configured budget; the tail is lost, and marked. */
export function clipBody(content: string, maxBytes: number): { content: string; truncated: boolean } {
  if (maxBytes <= 0) return { content: '', truncated: content.length > 0 };
  const buffer = Buffer.from(content, 'utf8');
  if (buffer.byteLength <= maxBytes) return { content, truncated: false };
  // Cut on a byte boundary and drop the partial multi-byte tail: `toString` on a sliced
  // buffer replaces it with U+FFFD, which would corrupt an otherwise honest excerpt.
  const sliced = buffer.subarray(0, maxBytes).toString('utf8');
  return { content: sliced.endsWith('\uFFFD') ? sliced.slice(0, -1) : sliced, truncated: true };
}

/** Insert or replace the trace header row. Safe to call twice with the same values. */
export function insertTrace(record: TraceRecord): void {
  execute(
    `INSERT INTO request_traces
       (trace_id, request_log_id, created_at, completed_at, user_id, api_key_id, protocol, path,
        model, route_model, upstream_model, stream, status, capture_mode, capture_state,
        span_count, agent_run_count, agent_applied, request_bytes, response_bytes,
        stored_body_bytes, truncated, redaction_hits, redaction_version, conversation_key, turn,
        expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (trace_id) DO UPDATE SET
       request_log_id = excluded.request_log_id,
       completed_at = excluded.completed_at,
       status = excluded.status,
       capture_state = excluded.capture_state,
       span_count = excluded.span_count,
       agent_run_count = excluded.agent_run_count,
       request_bytes = excluded.request_bytes,
       response_bytes = excluded.response_bytes,
       stored_body_bytes = excluded.stored_body_bytes,
       truncated = excluded.truncated,
       redaction_hits = excluded.redaction_hits`,
    [
      record.traceId,
      record.requestLogId,
      Math.trunc(record.createdAt),
      intOrNull(record.completedAt),
      record.userId,
      record.apiKeyId,
      record.protocol,
      record.path,
      record.model,
      record.routeModel,
      record.upstreamModel,
      record.stream ? 1 : 0,
      intOrNull(record.status),
      record.captureMode,
      record.captureState,
      Math.trunc(record.spanCount),
      Math.trunc(record.agentRunCount),
      record.agentApplied,
      Math.trunc(record.requestBytes),
      Math.trunc(record.responseBytes),
      Math.trunc(record.storedBodyBytes),
      record.truncated ? 1 : 0,
      Math.trunc(record.redactionHits),
      Math.trunc(record.redactionVersion),
      record.conversationKey,
      intOrNull(record.turn),
      Math.trunc(record.expiresAt),
    ],
  );
}

/** Append the spans of one flush; ids are stable, so a retry overwrites instead of duplicating. */
export function appendSpans(traceId: string, spans: readonly TraceSpanRecord[]): void {
  for (const span of spans) {
    execute(
      `INSERT OR REPLACE INTO request_trace_spans
         (trace_id, seq, stage, kind, label, outcome, reason, started_at, ended_at, latency_ms,
          attempt, provider_id, credential_id, egress_node_id, run_id, detail_json, body_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        traceId,
        Math.trunc(span.seq),
        span.stage,
        span.kind,
        span.label,
        span.outcome,
        span.reason,
        Math.trunc(span.startedAt),
        intOrNull(span.endedAt),
        intOrNull(span.latencyMs),
        intOrNull(span.attempt),
        span.providerId,
        span.credentialId,
        span.egressNodeId,
        span.runId,
        JSON.stringify(span.detail ?? {}),
        Math.trunc(span.bodyCount),
      ],
    );
  }
}

/** Append the bodies of one flush. */
export function appendBodies(traceId: string, bodies: readonly TraceBodyRecord[]): void {
  for (const body of bodies) {
    execute(
      `INSERT OR REPLACE INTO request_trace_bodies
         (trace_id, seq, part, role, mime, encoding, bytes, sha256, truncated, redaction_hits,
          content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        traceId,
        Math.trunc(body.seq),
        Math.trunc(body.part),
        body.role,
        body.mime,
        body.encoding,
        Math.trunc(body.bytes),
        body.sha256,
        body.truncated ? 1 : 0,
        Math.trunc(body.redactionHits),
        body.content,
        Math.trunc(body.createdAt),
      ],
    );
  }
}

/**
 * Write one whole trace in a single transaction.
 *
 * Deliberately *not* sharing a transaction with `request_logs` (spec §5.7 RV-04): a flush
 * runs from a stream pump, and a stream pump cannot hand its work back to an outer
 * transaction. Logs are the billing truth; traces are evidence. Evidence may be lost.
 */
export function writeTrace(
  record: TraceRecord,
  spans: readonly TraceSpanRecord[],
  bodies: readonly TraceBodyRecord[],
): void {
  withTransaction(() => {
    insertTrace(record);
    appendSpans(record.traceId, spans);
    appendBodies(record.traceId, bodies);
  });
}

/** Look one trace header up by id. */
export function getTraceRecord(traceId: string): TraceRow | null {
  return queryOne<TraceRow>('SELECT * FROM request_traces WHERE trace_id = ?', [traceId]) ?? null;
}

/** Every span of one trace, in the order they happened. */
export function listTraceSpans(traceId: string): TraceSpanRow[] {
  return queryAll<TraceSpanRow>(
    'SELECT * FROM request_trace_spans WHERE trace_id = ? ORDER BY seq ASC',
    [traceId],
  );
}

/** The bodies of one trace, or of one span when `seq` is given. */
export function listTraceBodies(
  traceId: string,
  filter: { seq?: number | null; role?: TraceBodyRole | null } = {},
): TraceBodyRow[] {
  const conditions = ['trace_id = ?'];
  const params: (string | number)[] = [traceId];
  if (filter.seq !== undefined && filter.seq !== null) {
    conditions.push('seq = ?');
    params.push(Math.trunc(filter.seq));
  }
  if (filter.role) {
    conditions.push('role = ?');
    params.push(filter.role);
  }
  return queryAll<TraceBodyRow>(
    `SELECT * FROM request_trace_bodies WHERE ${conditions.join(' AND ')} ORDER BY seq ASC, part ASC`,
    params,
  );
}

/** Body metadata only - what the detail endpoint returns instead of 256 KiB of text. */
export interface TraceBodyRef {
  seq: number;
  role: TraceBodyRole;
  part: number;
  mime: string;
  encoding: 'utf8' | 'gzip+base64';
  bytes: number;
  sha256: string;
  truncated: boolean;
}

export function listTraceBodyRefs(traceId: string): TraceBodyRef[] {
  return queryAll<TraceBodyRef>(
    `SELECT seq, role, part, mime, encoding, bytes, sha256, truncated
       FROM request_trace_bodies WHERE trace_id = ? ORDER BY seq ASC, part ASC`,
    [traceId],
  );
}

/** The `agent_runs` rows this trace touched, for the activity-stream back-link. */
export function listTraceRunIds(traceId: string): string[] {
  return queryAll<{ run_id: string }>(
    'SELECT DISTINCT run_id FROM request_trace_spans WHERE trace_id = ? AND run_id IS NOT NULL',
    [traceId],
  ).map((row) => row.run_id);
}

/** Filters the admin list endpoint supports (spec §7). */
export interface ListTracesOptions {
  limit?: number | string | null;
  cursor?: string | null;
  userId?: string | null;
  apiKeyId?: string | null;
  model?: string | null;
  status?: number | string | null;
  captureState?: string | null;
  agentApplied?: string | null;
  hasBodies?: boolean;
}

export interface ListTracesResult {
  rows: TraceRow[];
  nextCursor: string | null;
}

export const DEFAULT_TRACE_LIMIT = 50;
export const MAX_TRACE_LIMIT = 200;

export function parseTraceLimit(value: ListTracesOptions['limit']): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TRACE_LIMIT;
  return Math.min(Math.trunc(parsed), MAX_TRACE_LIMIT);
}

/** Keyset cursor `<created_at>|<trace_id>`, the same shape the log listing uses. */
export function encodeTraceCursor(row: { created_at: number; trace_id: string }): string {
  return `${Number(row.created_at)}|${row.trace_id}`;
}

export function parseTraceCursor(cursor: string | null | undefined): { createdAt: number; traceId: string } | null {
  if (typeof cursor !== 'string' || cursor.length === 0) return null;
  const separator = cursor.indexOf('|');
  if (separator <= 0) return null;
  const createdAt = Number.parseInt(cursor.slice(0, separator), 10);
  const traceId = cursor.slice(separator + 1);
  if (!Number.isFinite(createdAt) || traceId.length === 0) return null;
  return { createdAt, traceId };
}

/**
 * Keyset paginated trace listing.
 *
 * Every filter is opt-in and contributes neither a condition nor a bound value when absent,
 * so the generated SQL is stable for the common case (same discipline as `listRequestLogs`).
 */
export function listTraces(options: ListTracesOptions = {}): ListTracesResult {
  const limit = parseTraceLimit(options.limit);
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  const cursor = parseTraceCursor(options.cursor);
  if (cursor) {
    conditions.push('(created_at < ? OR (created_at = ? AND trace_id < ?))');
    params.push(cursor.createdAt, cursor.createdAt, cursor.traceId);
  }
  if (options.userId) {
    conditions.push('user_id = ?');
    params.push(options.userId);
  }
  if (options.apiKeyId) {
    conditions.push('api_key_id = ?');
    params.push(options.apiKeyId);
  }
  if (options.model) {
    conditions.push('model = ?');
    params.push(options.model);
  }
  if (options.status !== undefined && options.status !== null && String(options.status).trim() !== '') {
    const status = Number.parseInt(String(options.status), 10);
    if (Number.isFinite(status)) {
      conditions.push('status = ?');
      params.push(status);
    }
  }
  if (options.captureState) {
    conditions.push('capture_state = ?');
    params.push(options.captureState);
  }
  if (options.agentApplied) {
    conditions.push('agent_applied = ?');
    params.push(options.agentApplied);
  }
  if (options.hasBodies) conditions.push('stored_body_bytes > 0');

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll<TraceRow>(
    `SELECT * FROM request_traces ${where} ORDER BY created_at DESC, trace_id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return { rows: page, nextCursor: hasMore && last ? encodeTraceCursor(last) : null };
}

/** Total stored body bytes behind a set of traces; feeds the stats endpoint. */
export function sumStoredBodyBytes(): number {
  const row = queryOne<{ total: number | null }>(
    'SELECT SUM(stored_body_bytes) AS total FROM request_traces',
  );
  return row && row.total !== null ? Number(row.total) : 0;
}

/** How many traces carry a truncated body. */
export function countTruncatedTraces(): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM request_traces WHERE truncated = 1',
  );
  return row ? Number(row.total) : 0;
}

/** Oldest surviving trace, so an operator can tell "retention is working" from "never written". */
export function oldestTraceAt(): number | null {
  const row = queryOne<{ at: number | null }>('SELECT MIN(created_at) AS at FROM request_traces');
  return row && row.at !== null ? Number(row.at) : null;
}

/** How many traces were written since a timestamp. */
export function countTracesSince(sinceMs: number): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM request_traces WHERE created_at >= ?',
    [sinceMs],
  );
  return row ? Number(row.total) : 0;
}

/** Traces whose capture never closed because the process died mid-flight (spec §6.1). */
export function countStaleOpenTraces(now: number): number {
  const row = queryOne<{ total: number }>(
    "SELECT COUNT(*) AS total FROM request_traces WHERE capture_state = 'open' AND created_at < ?",
    [now - 3_600_000],
  );
  return row ? Number(row.total) : 0;
}

/** How many rows one prune batch may take; keeps a beat from holding the WAL writer. */
const PRUNE_BATCH = 500;
const PRUNE_MAX_BATCHES = 20;

/**
 * Delete every trace past its retention, in bounded batches (spec §6.4).
 *
 * Batched on purpose: a single `DELETE` over a week of traffic would hold the SQLite write
 * lock for the whole maintenance beat and stall live requests.
 *
 * @returns the number of `request_traces` rows removed (span and body rows follow them).
 */
export function pruneTraces(now: number = Date.now()): number {
  let removed = 0;
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    const expired = queryAll<{ trace_id: string }>(
      'SELECT trace_id FROM request_traces WHERE expires_at < ? LIMIT ?',
      [now, PRUNE_BATCH],
    );
    if (expired.length === 0) break;
    const ids = expired.map((row) => row.trace_id);
    const erased = eraseTraces(ids);
    removed += erased;
    // Nothing erased means another path took these rows: stop instead of re-reading them.
    if (erased === 0 || expired.length < PRUNE_BATCH) break;
  }
  return removed;
}

/**
 * Mark traces whose capture never closed as `partial` (spec §6.1 RV-14).
 *
 * The only place outside `finishTrace()` that may write `capture_state`: an `open` row older
 * than an hour means the process died between `openTrace()` and `flush()`, and leaving it
 * `open` would render forever as "still capturing".
 *
 * @returns how many rows were corrected.
 */
export function closeStaleTraces(now: number = Date.now()): number {
  return execute(
    "UPDATE request_traces SET capture_state = 'partial' WHERE capture_state = 'open' AND created_at < ?",
    [now - 3_600_000],
  ).changes;
}

/** Delete the given traces and their children in one transaction. @returns rows removed. */
export function eraseTraces(traceIds: readonly string[]): number {
  if (traceIds.length === 0) return 0;
  const marks = traceIds.map(() => '?').join(', ');
  return withTransaction(() => {
    execute(`DELETE FROM request_trace_bodies WHERE trace_id IN (${marks})`, [...traceIds]);
    execute(`DELETE FROM request_trace_spans WHERE trace_id IN (${marks})`, [...traceIds]);
    return execute(`DELETE FROM request_traces WHERE trace_id IN (${marks})`, [...traceIds]).changes;
  });
}

/** Compliance erase of one trace (spec §7 `DELETE`); `request_logs` and `agent_runs` stay. */
export function eraseTrace(traceId: string): boolean {
  return eraseTraces([traceId]) > 0;
}

/** Every trace of one account, for the `user_purge` branch (spec §9.4). */
export function eraseTracesForUser(userId: string): number {
  const rows = queryAll<{ trace_id: string }>(
    'SELECT trace_id FROM request_traces WHERE user_id = ? LIMIT ?',
    [userId, PRUNE_BATCH],
  );
  return rows.length === 0 ? 0 : eraseTraces(rows.map((row) => row.trace_id));
}

/** How long one trace body may be before it is gzipped (spec §6.4). */
export function encodeBody(content: string, inlineLimit: number): { content: string; encoding: 'utf8' | 'gzip+base64' } {
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes <= inlineLimit) return { content, encoding: 'utf8' };
  const gzipped = gzipSync(Buffer.from(content, 'utf8')).toString('base64');
  return { content: gzipped, encoding: 'gzip+base64' };
}

/** Decode a stored body back to text, whatever encoding it was written with. */
export function decodeBody(content: string, encoding: 'utf8' | 'gzip+base64'): string {
  if (encoding === 'utf8') return content;
  try {
    return gunzipSync(Buffer.from(content, 'base64')).toString('utf8');
  } catch (error) {
    console.error('[trace] unable to decode a stored body:', error instanceof Error ? error.message : error);
    return '';
  }
}
