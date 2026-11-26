/**
 * `graph_runs` and `graph_run_steps` (spec GW §2.7, §2.7.1, §5).
 *
 * The single-flight rule and the takeover rule live here together, because they are two halves
 * of one invariant: one live run per conversation per graph, and a new run may only be opened
 * after the previous one has been converged. Opening the new run first is what produced the
 * zombie case (P0-3): a run stuck in `active` blocks the unique index forever, and the
 * fail-open discipline swallows the error, so the member sees "this graph never runs again".
 */
import { execute, queryAll, queryOne, type SqliteValue } from '@/lib/db';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { recordEvent } from '@/lib/agent/graph/events';
import { bumpRunCounter } from '@/lib/agent/graph/repository';
import {
  newGraphRunId,
  type GraphDefinition,
  type GraphEndReason,
  type GraphReportedBy,
  type GraphRun,
  type GraphRunStatus,
  type GraphRunStep,
  type GraphStepOutcome,
} from '@/lib/agent/graph/types';

interface RunRow {
  id: string;
  workflow_id: string;
  workflow_revision: number;
  conversation_key: string;
  user_id: string;
  api_key_id: string | null;
  model_key: string;
  status: GraphRunStatus;
  current_node_id: string;
  steps_done: number;
  turns_in_node: number;
  started_at: number;
  updated_at: number;
  ended_at: number | null;
  end_reason: GraphEndReason | null;
}

const RUN_COLUMNS =
  'id, workflow_id, workflow_revision, conversation_key, user_id, api_key_id, model_key, status, ' +
  'current_node_id, steps_done, turns_in_node, started_at, updated_at, ended_at, end_reason';

function toRun(row: RunRow): GraphRun {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    workflowRevision: Number(row.workflow_revision),
    conversationKey: row.conversation_key,
    userId: row.user_id,
    apiKeyId: row.api_key_id,
    modelKey: row.model_key,
    status: row.status,
    currentNodeId: row.current_node_id,
    stepsDone: Number(row.steps_done),
    turnsInNode: Number(row.turns_in_node),
    startedAt: Number(row.started_at),
    updatedAt: Number(row.updated_at),
    endedAt: row.ended_at === null ? null : Number(row.ended_at),
    endReason: row.end_reason,
  };
}

export function getRun(id: string): GraphRun | null {
  const row = queryOne<RunRow>(`SELECT ${RUN_COLUMNS} FROM graph_runs WHERE id = ?`, [id]);
  return row ? toRun(row) : null;
}

/** The member's own run, or `null`: `/api/v1/graphs/runs/{id}` must not be an oracle either. */
export function getRunOwned(id: string, userId: string): GraphRun | null {
  const row = queryOne<RunRow>(`SELECT ${RUN_COLUMNS} FROM graph_runs WHERE id = ? AND user_id = ?`, [id, userId]);
  return row ? toRun(row) : null;
}

/** A live run of this conversation and graph, if one exists (used by the takeover path). */
export function findLiveRun(conversationKey: string, workflowId: string): GraphRun | null {
  const row = queryOne<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM graph_runs
      WHERE conversation_key = ? AND workflow_id = ? AND status IN ('pending', 'active')`,
    [conversationKey, workflowId],
  );
  return row ? toRun(row) : null;
}

export interface ClaimInput {
  workflowId: string;
  workflowRevision: number;
  definition: GraphDefinition;
  conversationKey: string;
  userId: string;
  apiKeyId: string | null;
  modelKey: string;
  entryNodeId: string;
  now?: number;
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE constraint failed') || message.includes('constraint failed: graph_runs');
}

/**
 * Open a run, converging whatever was there first (§2.7.1, step 1 then step 2).
 *
 * Returns `null` when even the retry lost the race: the caller then simply does not inject this
 * turn. A degraded turn is always better than a 5xx, and the event explains it afterwards.
 */
export function claimRun(input: ClaimInput): GraphRun | null {
  const now = input.now ?? Date.now();
  const claim = (): GraphRun | null => {
    // Converge first, and remember *which* runs were converged: the audit line has to name them,
    // otherwise "why did my workflow start over" has no answer on the timeline (spec GW §2.7.1).
    const superseded = listLiveRuns(input.conversationKey, input.workflowId);
    convergeLive(input.conversationKey, input.workflowId, now);
    for (const previous of superseded) {
      recordEvent({
        workflowId: input.workflowId,
        runId: previous.id,
        nodeId: previous.currentNodeId,
        kind: 'abandoned',
        detail: { superseded: true, reason: 'superseded', steps: previous.stepsDone },
        actor: 'platform',
        at: now,
      });
    }
    const id = newGraphRunId();
    execute(
      `INSERT INTO graph_runs
         (id, workflow_id, workflow_revision, conversation_key, user_id, api_key_id, model_key,
          status, current_node_id, steps_done, turns_in_node, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 0, 0, ?, ?)`,
      [
        id,
        input.workflowId,
        input.workflowRevision,
        input.conversationKey,
        input.userId,
        input.apiKeyId,
        input.modelKey,
        input.entryNodeId,
        now,
        now,
      ],
    );
    const created = getRun(id);
    if (!created) return null;
    bumpRunCounter(input.workflowId, 'run', now);
    recordEvent({
      workflowId: input.workflowId,
      runId: id,
      nodeId: input.entryNodeId,
      kind: 'triggered',
      detail: { revision: input.workflowRevision },
      actor: 'platform',
      at: now,
    });
    return created;
  };
  try {
    return claim();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Concurrent double-open of the same graph: converge again, insert once more, then give up.
    try {
      return claim();
    } catch (retryError) {
      recordEvent({
        workflowId: input.workflowId,
        kind: 'advance_error',
        detail: { stage: 'claim' },
        actor: 'platform',
        at: now,
      });
      console.warn(
        '[graph] unable to claim a run:',
        retryError instanceof Error ? retryError.message : retryError,
      );
      return null;
    }
  }
}

/** Step 1 of the takeover: abandon every live run of this conversation and graph. */
export function convergeLive(conversationKey: string, workflowId: string, now = Date.now()): number {
  return execute(
    `UPDATE graph_runs
        SET status = 'abandoned', end_reason = 'superseded', ended_at = ?, updated_at = ?
      WHERE conversation_key = ? AND workflow_id = ? AND status IN ('pending', 'active')`,
    [now, now, conversationKey, workflowId],
  ).changes;
}

/** The live runs `convergeLive` is about to close: read first, so each one can be recorded. */
export function listLiveRuns(conversationKey: string, workflowId: string): GraphRun[] {
  const rows = queryAll<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM graph_runs
      WHERE conversation_key = ? AND workflow_id = ? AND status IN ('pending', 'active')`,
    [conversationKey, workflowId],
  );
  return rows.map(toRun);
}

/**
 * One conditional step of the run, the seat of AC-GW-20.
 *
 * `WHERE current_node_id = ?` is the whole concurrency control: two clients reporting the same
 * node at the same time both run this statement, and exactly one sees `changes = 1`.
 */
export function advanceNode(runId: string, fromNodeId: string, toNodeId: string, now = Date.now()): number {
  return execute(
    `UPDATE graph_runs
        SET current_node_id = ?, steps_done = steps_done + 1, turns_in_node = 0, updated_at = ?
      WHERE id = ? AND status = 'active' AND current_node_id = ?`,
    [toNodeId, now, runId, fromNodeId],
  ).changes;
}

/** Count a turn spent in the current node; the `timeoutTurns` ceiling reads it. */
export function bumpTurnsInNode(runId: string, now = Date.now()): number {
  execute('UPDATE graph_runs SET turns_in_node = turns_in_node + 1, updated_at = ? WHERE id = ? AND status = ?', [
    now,
    runId,
    'active',
  ]);
  const row = queryOne<{ turns_in_node: number }>('SELECT turns_in_node FROM graph_runs WHERE id = ?', [runId]);
  return Number(row?.turns_in_node ?? 0);
}

export type RunTerminal = Extract<GraphRunStatus, 'completed' | 'abandoned' | 'failed'>;

/** Close a run. `changes = 0` means somebody else closed it first - never an error. */
export function finishRun(
  runId: string,
  status: RunTerminal,
  reason: GraphEndReason | null,
  now = Date.now(),
): boolean {
  const changes = execute(
    `UPDATE graph_runs
        SET status = ?, end_reason = ?, ended_at = ?, updated_at = ?
      WHERE id = ? AND status IN ('pending', 'active')`,
    [status, reason, now, now, runId],
  ).changes;
  return changes > 0;
}

/** The terminal transition plus the counters and the event that go with it. */
export function closeRun(input: {
  run: GraphRun;
  status: RunTerminal;
  reason: GraphEndReason | null;
  event: 'completed' | 'abandoned' | 'run_capped' | 'stuck';
  detail?: Record<string, unknown>;
  now?: number;
}): boolean {
  const now = input.now ?? Date.now();
  if (!finishRun(input.run.id, input.status, input.reason, now)) return false;
  recordEvent({
    workflowId: input.run.workflowId,
    runId: input.run.id,
    nodeId: input.run.currentNodeId,
    kind: input.event,
    detail: { reason: input.reason, steps: input.run.stepsDone, ...input.detail },
    actor: 'platform',
    at: now,
  });
  bumpRunCounter(input.run.workflowId, input.status === 'completed' ? 'completed' : 'abandoned', now);
  return true;
}

/* ---- steps ------------------------------------------------------------------------ */

/**
 * Enter a node: one row per visit, keyed by its sequence number.
 *
 * The sequence is allocated from the ledger itself rather than from `graph_runs.steps_done`,
 * because the two disagree as soon as an outcome is reported for a node that has no open row:
 * `reportStepOutcome` inserts a visit row of its own, `steps_done` never counts it, and every
 * later visit then collides on `(run_id, seq)` and is dropped by `DO NOTHING`. The visible
 * symptom is a timeline missing the node the run actually moved to - found while adding the
 * `timeout` writer (AC-GW-38), which writes exactly such a row.
 */
export function enterStep(runId: string, nodeId: string, now = Date.now()): void {
  // One statement, not `SELECT max(seq)` followed by `INSERT`: two turns of the same run can enter
  // a node concurrently, and a read-then-write hands both the same next number, so the second row
  // would be dropped by `DO NOTHING` - the very loss this signature change exists to stop. The
  // subselect is evaluated inside the same statement, so SQLite serialises it against the writer.
  execute(
    `INSERT INTO graph_run_steps (run_id, seq, node_id, entered_at)
     SELECT ?, ifnull(max(seq), 0) + 1, ?, ? FROM graph_run_steps WHERE run_id = ?
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [runId, nodeId, now, runId],
  );
}

/**
 * Record the outcome of the current step, idempotently (AC-GW-27).
 *
 * The partial unique index `(run_id, node_id, outcome) WHERE outcome IS NOT NULL` is what makes
 * a triple report one row; `changes = 0` therefore means "already reported", which is a
 * success, not a conflict.
 *
 * The `seq = (SELECT max(seq) ...)` predicate is not cosmetic: a graph may legitimately revisit a
 * node (`maxVisits` is 1..5), so one run can hold several open visit rows for the same node. A
 * report is a verdict on the visit that is open *now*, and stamping every open row would put the
 * same `(run, node, outcome)` on two rows - the partial index rejects that, so the write would
 * fail, `isUniqueViolation` would swallow it and answer `false`, and the outcome would vanish
 * while the caller believes it was recorded. So exactly one row is ever stamped.
 */
export function reportStepOutcome(input: {
  runId: string;
  nodeId: string;
  outcome: GraphStepOutcome;
  reportedBy: GraphReportedBy;
  edgeId?: string | null;
  latencyMs?: number | null;
  now?: number;
}): boolean {
  const now = input.now ?? Date.now();
  const latest = queryOne<{ seq: number }>(
    'SELECT ifnull(max(seq), 0) AS seq FROM graph_run_steps WHERE run_id = ?',
    [input.runId],
  );
  const nextSeq = Number(latest?.seq ?? 0);
  try {
    const changes = execute(
      `UPDATE graph_run_steps
          SET outcome = ?, reported_by = ?, left_at = COALESCE(left_at, ?), edge_id = ?, latency_ms = ?
        WHERE run_id = ? AND node_id = ? AND outcome IS NULL
          AND seq = (SELECT max(seq) FROM graph_run_steps
                      WHERE run_id = ? AND node_id = ? AND outcome IS NULL)`,
      [
        input.outcome,
        input.reportedBy,
        now,
        input.edgeId ?? null,
        input.latencyMs ?? null,
        input.runId,
        input.nodeId,
        input.runId,
        input.nodeId,
      ],
    ).changes;
    if (changes > 0) return true;
    // No open row: this is the first report for a node the advance path had not opened yet.
    // The conflict target repeats the partial index's `WHERE`, which is what SQLite requires for
    // an `ON CONFLICT` against `idx_graph_run_steps_outcome` (a bare column list does not match a
    // partial index and raises "ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE
    // constraint").
    execute(
      `INSERT INTO graph_run_steps
         (run_id, seq, node_id, entered_at, left_at, outcome, reported_by, edge_id, latency_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (run_id, node_id, outcome) WHERE outcome IS NOT NULL DO NOTHING`,
      [
        input.runId,
        nextSeq + 1,
        input.nodeId,
        now,
        now,
        input.outcome,
        input.reportedBy,
        input.edgeId ?? null,
        input.latencyMs ?? null,
      ],
    );
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

interface StepRow {
  run_id: string;
  seq: number;
  node_id: string;
  entered_at: number;
  left_at: number | null;
  outcome: GraphStepOutcome | null;
  reported_by: GraphReportedBy | null;
  edge_id: string | null;
  latency_ms: number | null;
}

export function listSteps(runId: string): GraphRunStep[] {
  const rows = queryAll<StepRow>(
    `SELECT run_id, seq, node_id, entered_at, left_at, outcome, reported_by, edge_id, latency_ms
       FROM graph_run_steps WHERE run_id = ? ORDER BY seq`,
    [runId],
  );
  return rows.map((row) => ({
    runId: row.run_id,
    seq: Number(row.seq),
    nodeId: row.node_id,
    enteredAt: Number(row.entered_at),
    leftAt: row.left_at === null ? null : Number(row.left_at),
    outcome: row.outcome,
    reportedBy: row.reported_by,
    edgeId: row.edge_id,
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
  }));
}

/* ---- listings --------------------------------------------------------------------- */

export interface RunFilters {
  status?: GraphRunStatus;
  limit?: number;
  cursor?: string | null;
}

function runLimit(limit: number | undefined): number {
  return Math.min(GRAPH_LIMITS.runRowsMax, Math.max(1, Math.trunc(limit ?? 20)));
}

function runPage(where: string, params: SqliteValue[], filters: RunFilters): GraphRun[] {
  const limit = runLimit(filters.limit);
  const clauses = [where];
  const bound = [...params];
  if (filters.status) {
    clauses.push('status = ?');
    bound.push(filters.status);
  }
  if (filters.cursor) {
    const startedAt = Number(filters.cursor);
    if (Number.isFinite(startedAt)) {
      clauses.push('started_at < ?');
      bound.push(startedAt);
    }
  }
  const rows = queryAll<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM graph_runs WHERE ${clauses.join(' AND ')}
      ORDER BY started_at DESC, id DESC LIMIT ?`,
    [...bound, limit],
  );
  return rows.map(toRun);
}

export function listRunsOfWorkflow(workflowId: string, userId: string, filters: RunFilters = {}): GraphRun[] {
  return runPage('workflow_id = ? AND user_id = ?', [workflowId, userId], filters);
}

export function listRunsOfUser(userId: string, filters: RunFilters = {}): GraphRun[] {
  return runPage('user_id = ?', [userId], filters);
}

/** The administrator view: every run, ids and verdicts only, never any content (§6.3). */
export function listAllRuns(filters: RunFilters = {}): GraphRun[] {
  return runPage('1 = 1', [], filters);
}

/** Retention of finished runs; a live run is never pruned. */
export function pruneGraphRuns(days: number, now = Date.now()): number {
  return execute("DELETE FROM graph_runs WHERE status NOT IN ('pending', 'active') AND started_at < ?", [
    now - days * 86_400_000,
  ]).changes;
}
