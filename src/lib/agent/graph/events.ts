/**
 * The audit stream (spec GW §5, `graph_events`).
 *
 * Two rules, both learned from the planes next door:
 *  - `recordEvent` never throws. It is called from the request hot path, and losing an audit
 *    line must never cost the user their answer.
 *  - `detail` carries ids, scores and enums only. Nothing a user or a model wrote is ever
 *    stored here, which is what makes the table safe to keep for 180 days.
 */
import { execute, queryAll, type SqliteValue } from '@/lib/db';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { newGraphEventId, type GraphEvent, type GraphEventKind } from '@/lib/agent/graph/types';

export interface RecordEventInput {
  kind: GraphEventKind;
  workflowId?: string | null;
  runId?: string | null;
  nodeId?: string | null;
  detail?: Record<string, unknown>;
  actor?: string | null;
  at?: number;
}

/** Detail is clipped: an event row is a signal, not a document. */
const DETAIL_MAX = 1000;

function clipDetail(detail: Record<string, unknown> | undefined): string {
  if (!detail) return '{}';
  try {
    const json = JSON.stringify(detail);
    return json.length <= DETAIL_MAX ? json : `${json.slice(0, DETAIL_MAX - 1)}…`;
  } catch {
    return '{}';
  }
}

export function recordEvent(input: RecordEventInput): void {
  try {
    execute(
      `INSERT INTO graph_events (id, at, workflow_id, run_id, node_id, kind, detail, actor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newGraphEventId(),
        input.at ?? Date.now(),
        input.workflowId ?? null,
        input.runId ?? null,
        input.nodeId ?? null,
        input.kind,
        clipDetail(input.detail),
        input.actor ?? null,
      ],
    );
  } catch (error) {
    console.warn('[graph] unable to record an event:', error instanceof Error ? error.message : error);
  }
}

interface EventRow {
  id: string;
  at: number;
  workflow_id: string | null;
  run_id: string | null;
  node_id: string | null;
  kind: GraphEventKind;
  detail: string;
  actor: string | null;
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

export function listRunEvents(runId: string, limit = 100): GraphEvent[] {
  const rows = queryAll<EventRow>(
    `SELECT id, at, workflow_id, run_id, node_id, kind, detail, actor
       FROM graph_events WHERE run_id = ? ORDER BY at DESC, id DESC LIMIT ?`,
    [runId, limit],
  );
  return rows.map((row) => ({
    id: row.id,
    at: Number(row.at),
    workflowId: row.workflow_id,
    runId: row.run_id,
    nodeId: row.node_id,
    kind: row.kind,
    detail: parseDetail(row.detail),
    actor: row.actor,
  }));
}

export function listWorkflowEvents(workflowId: string, limit = 100): GraphEvent[] {
  const rows = queryAll<EventRow>(
    `SELECT id, at, workflow_id, run_id, node_id, kind, detail, actor
       FROM graph_events WHERE workflow_id = ? ORDER BY at DESC, id DESC LIMIT ?`,
    [workflowId, limit],
  );
  return rows.map((row) => ({
    id: row.id,
    at: Number(row.at),
    workflowId: row.workflow_id,
    runId: row.run_id,
    nodeId: row.node_id,
    kind: row.kind,
    detail: parseDetail(row.detail),
    actor: row.actor,
  }));
}

/** Retention: the audit stream keeps one hundred and eighty days, like `skill_events`. */
export function pruneGraphEvents(days: number = GRAPH_LIMITS.eventRetentionDays, now: number = Date.now()): number {
  const cutoff = now - days * 86_400_000;
  return execute('DELETE FROM graph_events WHERE at < ?', [cutoff]).changes;
}

/** How many events of one kind a run already has: the takeover check reads this in tests. */
export function countRunEvents(runId: string, kind: GraphEventKind): number {
  const rows = queryAll<{ n: number }>(
    'SELECT count(*) AS n FROM graph_events WHERE run_id = ? AND kind = ?',
    [runId, kind] as SqliteValue[],
  );
  return Number(rows[0]?.n ?? 0);
}
