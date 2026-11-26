/**
 * `graph_usage_daily` (spec GW §5): nine counters per day, per graph, per source.
 *
 * No `user_id` and no conversation key, on purpose: erasing a member must never have to touch
 * this table, which is exactly what lets it be pre-aggregated and kept for 180 days. The
 * source is `user` or `platform` (the graph's own scope), so "a template the platform shipped"
 * and "a graph somebody wrote" can be told apart without identifying anybody.
 */
import { execute, queryAll } from '@/lib/db';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import type { GraphScope } from '@/lib/agent/graph/types';

export type GraphUsageCounter =
  | 'nominated'
  | 'triggered'
  | 'injected'
  | 'advanced'
  | 'completed'
  | 'abandoned'
  | 'unmet';

const COUNTERS: ReadonlySet<string> = new Set([
  'nominated',
  'triggered',
  'injected',
  'advanced',
  'completed',
  'abandoned',
  'unmet',
]);

export function utcDay(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * One increment. Buffered by the caller where it can be (the hot path already batches its
 * bookkeeping), called directly where it cannot.
 */
export function bumpGraphUsage(input: {
  workflowId: string;
  source: GraphScope;
  counter: GraphUsageCounter;
  now?: number;
  by?: number;
}): void {
  if (!COUNTERS.has(input.counter)) return;
  const day = utcDay(input.now ?? Date.now());
  const amount = input.by ?? 1;
  execute(
    `INSERT INTO graph_usage_daily (day, workflow_id, source, ${input.counter})
     VALUES (?, ?, ?, ?)
     ON CONFLICT (day, workflow_id, source) DO UPDATE SET
       ${input.counter} = ${input.counter} + excluded.${input.counter}`,
    [day, input.workflowId, input.source, amount],
  );
}

export interface GraphUsageTotals {
  nominated: number;
  triggered: number;
  injected: number;
  advanced: number;
  completed: number;
  abandoned: number;
  unmet: number;
}

interface UsageRow {
  nominated: number;
  triggered: number;
  injected: number;
  advanced: number;
  completed: number;
  abandoned: number;
  unmet: number;
}

/** Sums over a window ending at `now`; the console shows 7 and 30 days by default. */
export function readUsageTotals(days: number, now: number = Date.now()): GraphUsageTotals {
  const cutoff = utcDay(now - Math.max(1, days) * 86_400_000);
  const row = queryAll<UsageRow>(
    `SELECT ifnull(sum(nominated), 0) AS nominated, ifnull(sum(triggered), 0) AS triggered,
            ifnull(sum(injected), 0) AS injected, ifnull(sum(advanced), 0) AS advanced,
            ifnull(sum(completed), 0) AS completed, ifnull(sum(abandoned), 0) AS abandoned,
            ifnull(sum(unmet), 0) AS unmet
       FROM graph_usage_daily WHERE day >= ?`,
    [cutoff],
  )[0];
  return {
    nominated: Number(row?.nominated ?? 0),
    triggered: Number(row?.triggered ?? 0),
    injected: Number(row?.injected ?? 0),
    advanced: Number(row?.advanced ?? 0),
    completed: Number(row?.completed ?? 0),
    abandoned: Number(row?.abandoned ?? 0),
    unmet: Number(row?.unmet ?? 0),
  };
}

export interface GraphUsageTopRow {
  workflowId: string;
  triggered: number;
  completed: number;
}

export function readUsageTop(days: number, limit = 10, now: number = Date.now()): GraphUsageTopRow[] {
  const cutoff = utcDay(now - Math.max(1, days) * 86_400_000);
  const rows = queryAll<{ workflow_id: string; triggered: number; completed: number }>(
    `SELECT workflow_id, ifnull(sum(triggered), 0) AS triggered, ifnull(sum(completed), 0) AS completed
       FROM graph_usage_daily WHERE day >= ?
      GROUP BY workflow_id
      ORDER BY triggered DESC, completed DESC
      LIMIT ?`,
    [cutoff, limit],
  );
  return rows.map((row) => ({
    workflowId: row.workflow_id,
    triggered: Number(row.triggered),
    completed: Number(row.completed),
  }));
}

/** Retention: 180 days, the same window `skill_usage_daily` uses. */
export function pruneGraphUsage(days: number = GRAPH_LIMITS.usageRetentionDays, now: number = Date.now()): number {
  const cutoff = utcDay(now - days * 86_400_000);
  return execute('DELETE FROM graph_usage_daily WHERE day < ?', [cutoff]).changes;
}

/**
 * `budgetDropped` answers "how often did the budget throw the segment away": the injection
 * counter minus the trigger counter is not that number, so the degrade path increments
 * `unmet` when a triggered graph produced no segment at all.
 */
export function budgetDropRate(totals: GraphUsageTotals): number {
  return totals.triggered === 0 ? 0 : Math.min(1, totals.unmet / totals.triggered);
}
