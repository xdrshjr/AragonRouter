/**
 * The planning queue (spec GW §2.8, AC-GW-30).
 *
 * `POST /api/me/graphs/plan` answers 202 with a job id and returns immediately: planning is one
 * fast-model call, which is far too slow to hold a request open. The work is therefore started
 * with a promise that **must** carry its own `.catch()` - Node 22 kills the process on an
 * unhandled rejection, and a planner that throws is not a reason to take the gateway down.
 */
import { execute, queryAll, queryOne } from '@/lib/db';
import type { callFastModelUnguarded } from '@/lib/agent/fast/call';
import { GraphError, graphNotFound } from '@/lib/agent/graph/errors';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { planGraph } from '@/lib/agent/graph/planner';
import { recordEvent } from '@/lib/agent/graph/events';
import {
  newGraphPlanJobId,
  type GraphDefinition,
  type GraphPlanJob,
  type GraphPlanJobStatus,
} from '@/lib/agent/graph/types';

interface JobRow {
  id: string;
  user_id: string;
  intent: string;
  status: GraphPlanJobStatus;
  draft_json: string | null;
  model_label: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  error_code: string | null;
  error_message: string | null;
  applied_workflow_id: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

function parseDraft(raw: string | null): GraphDefinition | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GraphDefinition;
  } catch {
    return null;
  }
}

function toJob(row: JobRow): GraphPlanJob {
  return {
    id: row.id,
    userId: row.user_id,
    intent: row.intent,
    status: row.status,
    draft: parseDraft(row.draft_json),
    modelLabel: row.model_label,
    promptTokens: row.prompt_tokens === null ? null : Number(row.prompt_tokens),
    completionTokens: row.completion_tokens === null ? null : Number(row.completion_tokens),
    errorCode: row.error_code,
    errorMessage: row.error_message,
    appliedWorkflowId: row.applied_workflow_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
  };
}

export function createPlanJob(userId: string, intent: string, now = Date.now()): GraphPlanJob {
  const id = newGraphPlanJobId();
  execute(
    `INSERT INTO graph_plan_jobs (id, user_id, intent, status, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', ?, ?)`,
    [id, userId, intent.slice(0, GRAPH_LIMITS.planIntentMax), now, now],
  );
  const created = getJob(userId, id);
  if (!created) throw graphNotFound('plan job');
  return created;
}

export function getJob(userId: string, id: string): GraphPlanJob | null {
  const row = queryOne<JobRow>(
    'SELECT * FROM graph_plan_jobs WHERE id = ? AND user_id = ?',
    [id, userId],
  );
  return row ? toJob(row) : null;
}

export function listJobs(userId: string, limit = 20): GraphPlanJob[] {
  const rows = queryAll<JobRow>(
    'SELECT * FROM graph_plan_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, Math.min(limit, 50)],
  );
  return rows.map(toJob);
}

/** How many jobs one member already queued today: the per-day cap, read not guessed. */
export function countJobsToday(userId: string, now = Date.now()): number {
  const dayStart = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  const row = queryOne<{ n: number }>(
    'SELECT count(*) AS n FROM graph_plan_jobs WHERE user_id = ? AND created_at >= ?',
    [userId, dayStart],
  );
  return Number(row?.n ?? 0);
}

export function countJobsInFlight(userId: string): number {
  const row = queryOne<{ n: number }>(
    "SELECT count(*) AS n FROM graph_plan_jobs WHERE user_id = ? AND status IN ('queued', 'running')",
    [userId],
  );
  return Number(row?.n ?? 0);
}

function markRunning(id: string, now: number): void {
  execute("UPDATE graph_plan_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'", [
    now,
    id,
  ]);
}

function markSucceeded(id: string, result: Awaited<ReturnType<typeof planGraph>>, now: number): void {
  execute(
    `UPDATE graph_plan_jobs
        SET status = 'succeeded', draft_json = ?, model_label = ?, prompt_tokens = ?,
            completion_tokens = ?, updated_at = ?, finished_at = ?
      WHERE id = ?`,
    [
      result.definition === null ? null : JSON.stringify(result.definition),
      result.modelLabel,
      result.promptTokens,
      result.completionTokens,
      now,
      now,
      id,
    ],
  );
}

function markFailed(id: string, error: GraphError, now: number): void {
  execute(
    `UPDATE graph_plan_jobs
        SET status = 'failed', error_code = ?, error_message = ?, updated_at = ?, finished_at = ?
      WHERE id = ?`,
    [error.code, error.message.slice(0, GRAPH_LIMITS.planErrorMax), now, now, id],
  );
}

/**
 * Run one job. Never rejects: every failure path is a row update.
 *
 * The draft is written to the job row only. It becomes a `graph_workflows` row exclusively
 * through the explicit `apply` verb (AC-GW-29), so "the model suggested something" and
 * "the member accepted it" stay two different states.
 */
export async function runPlanJob(
  job: GraphPlanJob,
  options: { call?: typeof callFastModelUnguarded } = {},
): Promise<GraphPlanJob | null> {
  const now = Date.now();
  markRunning(job.id, now);
  try {
    const result = await planGraph(job.intent, { call: options.call });
    if (result.definition && result.error === null) {
      markSucceeded(job.id, result, Date.now());
      recordEvent({
        workflowId: null,
        kind: 'plan_applied',
        detail: { jobId: job.id, repairs: result.repairs, nodes: result.definition.nodes.length },
        actor: job.userId,
      });
    } else {
      markFailed(job.id, result.error ?? new GraphError('GRAPH_PLAN_FAILED', 'the draft is not usable'), Date.now());
    }
  } catch (error) {
    const wrapped =
      error instanceof GraphError
        ? error
        : new GraphError('GRAPH_PLAN_FAILED', error instanceof Error ? error.message : 'the planner failed');
    markFailed(job.id, wrapped, Date.now());
  }
  return getJob(job.userId, job.id);
}

/**
 * Fire and forget, with the `.catch()` the specification insists on (AC-GW-30).
 *
 * Extracted so the static assertion has one place to point at: `void runner.run(...)` is
 * always followed by `.catch(...)` in this file, never left bare.
 */
export function startPlanJob(job: GraphPlanJob): void {
  void runPlanJob(job)
    .catch((error: unknown) => {
      markFailed(
        job.id,
        new GraphError('GRAPH_PLAN_FAILED', error instanceof Error ? error.message : 'the planner failed'),
        Date.now(),
      );
    })
    .catch(() => undefined);
}

/** `apply`: the only path from a validated draft to a real (still draft-status) graph row. */
export function markApplied(jobId: string, workflowId: string, now = Date.now()): void {
  execute(
    'UPDATE graph_plan_jobs SET applied_workflow_id = ?, updated_at = ? WHERE id = ?',
    [workflowId, now, jobId],
  );
}

export function cancelJob(userId: string, jobId: string, now = Date.now()): boolean {
  return (
    execute(
      "UPDATE graph_plan_jobs SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('queued', 'running')",
      [now, jobId, userId],
    ).changes > 0
  );
}

/** Retention: plan jobs live thirty days, draft or not. */
export function prunePlanJobs(days: number = GRAPH_LIMITS.planJobRetentionDays, now = Date.now()): number {
  return execute('DELETE FROM graph_plan_jobs WHERE created_at < ?', [now - days * 86_400_000]).changes;
}
