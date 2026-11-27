import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { newRunId } from '@/lib/agent/ids';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { AgentRunKind, AgentRunStatus } from '@/lib/agent/types';

/** What a caller reports; `id` and `createdAt` are filled in when left out. */
export interface AgentRunInput {
  id?: string;
  userId: string;
  apiKeyId?: string | null;
  modelId?: string | null;
  kind: AgentRunKind;
  status: AgentRunStatus;
  reason?: string | null;
  fastLabel?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  conversationKey?: string | null;
  turn?: number | null;
  /** Never conversation text: ids, counts and codes only (spec 5.12). */
  detail?: Record<string, unknown>;
  createdAt?: number;
  /** C-TRACE: the request's forensic trace, when this row was produced inside one. */
  traceId?: string | null;
  /** The `seq` of this run's main span (the smallest of its spans); `null` = untraced. */
  traceSeq?: number | null;
}

export interface AgentRun {
  id: string;
  userId: string;
  apiKeyId: string | null;
  modelId: string | null;
  kind: AgentRunKind;
  status: AgentRunStatus;
  reason: string | null;
  fastLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  conversationKey: string | null;
  turn: number | null;
  detail: Record<string, unknown>;
  createdAt: number;
  /** C-TRACE: the request's trace; `null` for a row written outside a captured request. */
  traceId: string | null;
  /** The `seq` of this run's main span (the smallest of its spans); `null` = untraced. */
  traceSeq: number | null;
}

interface RunRow {
  id: string;
  user_id: string;
  api_key_id: string | null;
  model_id: string | null;
  kind: AgentRunKind;
  status: AgentRunStatus;
  reason: string | null;
  fast_label: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  latency_ms: number | null;
  conversation_key: string | null;
  turn: number | null;
  detail_json: string;
  created_at: number;
  trace_id?: string | null;
  trace_seq?: number | null;
}

function numOrNull(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Math.trunc(Number(value));
}

function parseDetail(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    userId: row.user_id,
    apiKeyId: row.api_key_id,
    modelId: row.model_id,
    kind: row.kind,
    status: row.status,
    reason: row.reason,
    fastLabel: row.fast_label,
    inputTokens: numOrNull(row.input_tokens),
    outputTokens: numOrNull(row.output_tokens),
    latencyMs: numOrNull(row.latency_ms),
    conversationKey: row.conversation_key,
    turn: numOrNull(row.turn),
    detail: parseDetail(row.detail_json),
    createdAt: Number(row.created_at),
    traceId: row.trace_id ?? null,
    traceSeq: numOrNull(row.trace_seq),
  };
}

const INSERT_SQL =
  'INSERT INTO agent_runs (id, user_id, api_key_id, model_id, kind, status, reason, fast_label, ' +
  'input_tokens, output_tokens, latency_ms, conversation_key, turn, detail_json, created_at, ' +
  'trace_id, trace_seq) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** Insert one activity row and return its id. */
export function insertRun(input: AgentRunInput): string {
  const id = input.id ?? newRunId();
  execute(INSERT_SQL, [
    id,
    input.userId,
    input.apiKeyId ?? null,
    input.modelId ?? null,
    input.kind,
    input.status,
    input.reason ?? null,
    input.fastLabel ?? null,
    numOrNull(input.inputTokens),
    numOrNull(input.outputTokens),
    numOrNull(input.latencyMs),
    input.conversationKey ?? null,
    numOrNull(input.turn),
    JSON.stringify(input.detail ?? {}),
    Math.trunc(input.createdAt ?? Date.now()),
    // C-TRACE: the trace this activity row belongs to, and the seq of its main span.
    input.traceId ?? null,
    numOrNull(input.traceSeq),
  ]);
  return id;
}

/** Insert many rows in one transaction (the bookkeeping buffer's flush). */
export function insertRuns(inputs: readonly AgentRunInput[]): void {
  if (inputs.length === 0) return;
  withTransaction(() => {
    for (const input of inputs) insertRun(input);
  });
}

export interface ListRunsOptions {
  /** Member scope: always set by `/api/me/agent`; admin lists leave it out. */
  userId?: string | null;
  kind?: AgentRunKind | null;
  status?: AgentRunStatus | null;
  limit?: number;
  /** Opaque `(created_at, id)` cursor from a previous page. */
  cursor?: string | null;
}

export interface RunPage {
  rows: AgentRun[];
  nextCursor: string | null;
}

function encodeCursor(row: AgentRun): string {
  return Buffer.from(`${row.createdAt}|${row.id}`).toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): { at: number; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const parsed = Number(at);
    return Number.isFinite(parsed) && id ? { at: parsed, id } : null;
  } catch {
    return null;
  }
}

/** Newest-first page of activity rows. */
export function listRuns(options: ListRunsOptions = {}): RunPage {
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.userId) {
    where.push('user_id = ?');
    params.push(options.userId);
  }
  if (options.kind) {
    where.push('kind = ?');
    params.push(options.kind);
  }
  if (options.status) {
    where.push('status = ?');
    params.push(options.status);
  }
  const cursor = decodeCursor(options.cursor);
  if (cursor) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(cursor.at, cursor.at, cursor.id);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = queryAll<RunRow>(
    `SELECT * FROM agent_runs ${clause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  ).map(toRun);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { rows: page, nextCursor: hasMore ? encodeCursor(page[page.length - 1] as AgentRun) : null };
}

/**
 * Triage rows (spec CA2 15.4.12) are `kind='reflection'` rows with `detail.mode='intake'`; every
 * review statistic must leave them out, so "reviews" stays a count of reviews. The `CASE` is lazy:
 * a row whose `detail_json` is damaged never reaches `json_extract` (which would raise
 * `malformed JSON`) and simply counts as a review, as it always did.
 *
 * `failures` deliberately does NOT use this filter: a triage that timed out or failed is a
 * failure the administrator wants to see, exactly as for a preflight wait.
 */
const NOT_INTAKE_ROW = `CASE WHEN json_valid(detail_json)
    THEN COALESCE(json_extract(detail_json, '$.mode'), '') ELSE '' END <> 'intake'`;

export interface RunCounts {
  injected: number;
  reviews: number;
  advice: number;
  learned: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
}

/** Aggregate counts since `sinceMs`, optionally for one user. */
export function countRunsSince(sinceMs: number, userId?: string): RunCounts {
  const scope = userId ? 'AND user_id = ?' : '';
  const params: (string | number)[] = userId ? [sinceMs, userId] : [sinceMs];
  const row = queryOne<Record<string, number | null>>(
    `SELECT
       SUM(CASE WHEN kind = 'inject' AND status = 'ok' THEN 1 ELSE 0 END) AS injected,
       SUM(CASE WHEN kind = 'reflection' AND status IN ('ok', 'advice', 'empty')
                 AND ${NOT_INTAKE_ROW} THEN 1 ELSE 0 END) AS reviews,
       SUM(CASE WHEN kind = 'reflection' AND status = 'advice'
                 AND ${NOT_INTAKE_ROW} THEN 1 ELSE 0 END) AS advice,
       SUM(CASE WHEN kind = 'learn' AND status = 'ok' THEN 1 ELSE 0 END) AS learned,
       SUM(CASE WHEN status IN ('failed', 'timeout', 'invalid_output') THEN 1 ELSE 0 END) AS failures,
       COALESCE(SUM(input_tokens), 0) AS input_tokens,
       COALESCE(SUM(output_tokens), 0) AS output_tokens
     FROM agent_runs WHERE created_at >= ? ${scope}`,
    params,
  );
  return {
    injected: Number(row?.injected ?? 0),
    reviews: Number(row?.reviews ?? 0),
    advice: Number(row?.advice ?? 0),
    learned: Number(row?.learned ?? 0),
    failures: Number(row?.failures ?? 0),
    inputTokens: Number(row?.input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
  };
}

export interface DailyRunPoint {
  day: string;
  injected: number;
  reviews: number;
  advice: number;
  learnProposals: number;
  failures: number;
}

/** Per-UTC-day series for the admin overview. */
export function dailyRunSeries(sinceMs: number): DailyRunPoint[] {
  const rows = queryAll<Record<string, string | number | null>>(
    `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day,
       SUM(CASE WHEN kind = 'inject' AND status = 'ok' THEN 1 ELSE 0 END) AS injected,
       SUM(CASE WHEN kind = 'reflection' AND status IN ('ok', 'advice', 'empty')
                 AND ${NOT_INTAKE_ROW} THEN 1 ELSE 0 END) AS reviews,
       SUM(CASE WHEN kind = 'reflection' AND status = 'advice'
                 AND ${NOT_INTAKE_ROW} THEN 1 ELSE 0 END) AS advice,
       SUM(CASE WHEN kind = 'learn' AND status = 'ok' THEN 1 ELSE 0 END) AS learn_proposals,
       SUM(CASE WHEN status IN ('failed', 'timeout', 'invalid_output') THEN 1 ELSE 0 END) AS failures
     FROM agent_runs WHERE created_at >= ? GROUP BY day ORDER BY day`,
    [sinceMs],
  );
  return rows.map((row) => ({
    day: String(row.day),
    injected: Number(row.injected ?? 0),
    reviews: Number(row.reviews ?? 0),
    advice: Number(row.advice ?? 0),
    learnProposals: Number(row.learn_proposals ?? 0),
    failures: Number(row.failures ?? 0),
  }));
}

/** Per-model injection counts (top N) for the admin overview. */
export function topModelsSince(sinceMs: number, limit = 10): { modelId: string; count: number }[] {
  return queryAll<{ model_id: string; n: number }>(
    `SELECT model_id, COUNT(*) AS n FROM agent_runs
     WHERE created_at >= ? AND kind = 'inject' AND status = 'ok' AND model_id IS NOT NULL
     GROUP BY model_id ORDER BY n DESC LIMIT ?`,
    [sinceMs, limit],
  ).map((row) => ({ modelId: row.model_id, count: Number(row.n) }));
}

/** Delete rows older than the retention window, then trim each user to the per-user cap. */
export function pruneRuns(retentionDays: number, now: number = Date.now()): number {
  const cutoff = now - retentionDays * 86_400_000;
  let removed = execute('DELETE FROM agent_runs WHERE created_at < ?', [cutoff]).changes;
  const heavy = queryAll<{ user_id: string }>(
    'SELECT user_id FROM agent_runs GROUP BY user_id HAVING COUNT(*) > ?',
    [AGENT_LIMITS.runsPerUserCap],
  );
  for (const { user_id: userId } of heavy) {
    removed += execute(
      `DELETE FROM agent_runs WHERE user_id = ? AND id NOT IN
         (SELECT id FROM agent_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`,
      [userId, userId, AGENT_LIMITS.runsPerUserCap],
    ).changes;
  }
  return removed;
}

/** Most recent activity timestamp of a user (admin user table). */
export function lastRunAt(userId: string): number | null {
  const row = queryOne<{ at: number | null }>(
    'SELECT MAX(created_at) AS at FROM agent_runs WHERE user_id = ?',
    [userId],
  );
  return row?.at === null || row?.at === undefined ? null : Number(row.at);
}

export function deleteRunsForUser(userId: string): number {
  return execute('DELETE FROM agent_runs WHERE user_id = ?', [userId]).changes;
}

/**
 * C-TRACE: the activity rows one trace touched, in the order the spans named them.
 *
 * Deliberately *not* scoped to a user: the caller is an administrator looking at a stored
 * trace, and the run ids came from that trace's own spans - there is no request input here
 * that could widen the query. Ids that no longer exist (a pruned row) are simply absent.
 */
export function getRunsByIds(ids: readonly string[]): AgentRun[] {
  const wanted = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.length > 0)));
  if (wanted.length === 0) return [];
  const marks = wanted.map(() => '?').join(', ');
  const rows = queryAll<RunRow>(`SELECT * FROM agent_runs WHERE id IN (${marks})`, wanted);
  const byId = new Map(rows.map((row) => [row.id, toRun(row)]));
  // Preserve the span order the caller handed in, so the panel lists them chronologically.
  return wanted.flatMap((id) => {
    const run = byId.get(id);
    return run ? [run] : [];
  });
}

/** One of a user's own activity rows; `null` for a missing id and for somebody else's. */
export function getRunOf(userId: string, id: string): AgentRun | null {
  const row = queryOne<RunRow>('SELECT * FROM agent_runs WHERE id = ? AND user_id = ?', [id, userId]);
  return row ? toRun(row) : null;
}

export interface PreflightWait {
  waitedMs: number;
  timedOut: boolean;
}

/**
 * Waits caused by preflight reviews since `sinceMs`, newest first, at most `limit` rows. The
 * percentiles are computed by the caller in JS: SQLite has no percentile and 2000 rows is cheap.
 */
export function preflightWaits(sinceMs: number, limit = 2000): PreflightWait[] {
  return queryAll<{ waited: number | null; status: string }>(
    `SELECT json_extract(detail_json, '$.waitedMs') AS waited, status FROM agent_runs
     WHERE kind = 'reflection' AND created_at >= ? AND json_valid(detail_json)
       AND json_extract(detail_json, '$.mode') = 'preflight'
     ORDER BY created_at DESC LIMIT ?`,
    [sinceMs, limit],
  ).map((row) => ({ waitedMs: Number(row.waited ?? 0), timedOut: row.status === 'timeout' }));
}
