import { execute, queryAll } from '@/lib/db';
import {
  getAirportPatrolBatch,
  getAirportPatrolBudgetMs,
  getAirportPatrolConcurrency,
  getAirportPatrolMode,
  getAirportSyncMode,
} from '@/lib/env';
import { clearStaleSyncRuns, syncAirport, type SyncReport } from '@/lib/egress/subscribe/sync';
import { recordProbeResult } from '@/lib/egress/nodes/state';
import {
  probeNode,
  testAirportNodes,
  type AirportProbeOptions,
  type AirportProbeSummary,
} from '@/lib/egress/nodes/probe';
import type { NodeProbeResult } from '@/lib/egress/types';
import type { AirportNodeRow } from '@/lib/egress/nodes/repository';

/**
 * The periodic pass: one subscription sync and one batch of node probes per heartbeat.
 *
 * It rides the *existing* 60 s credential-patrol heartbeat on purpose - no second timer, no
 * second process-global singleton. Two properties matter:
 *
 *  - **the whole pass is bounded** (default 25 s) so it always finishes inside a heartbeat;
 *    a pass that overruns would make the next beat skip and starve the health data;
 *  - **claim before probing**: `last_checked_at` is written with an optimistic `UPDATE`, and a
 *    `changes = 0` means someone else is already checking that node.
 */

export interface EgressPatrolOptions {
  now?: number;
  budgetMs?: number;
  concurrency?: number;
  /** Test seam: replaces the real probe. */
  probe?: (node: AirportNodeRow) => Promise<NodeProbeResult>;
  /** Test seam: replaces the real sync. */
  sync?: (airportId: string) => Promise<SyncReport>;
}

export interface EgressPatrolSummary {
  synced: number;
  syncError: string | null;
  probed: number;
  ok: number;
  failed: number;
  skipped: number;
  truncated: boolean;
  durationMs: number;
}

function emptySummary(): EgressPatrolSummary {
  return {
    synced: 0,
    syncError: null,
    probed: 0,
    ok: 0,
    failed: 0,
    skipped: 0,
    truncated: false,
    durationMs: 0,
  };
}

interface DueAirport {
  id: string;
  name: string;
}

/** The subscription that has waited longest for its next sync. */
function pickDueAirport(now: number): DueAirport | null {
  const row = queryAll<DueAirport>(
    `SELECT id, name FROM airports
      WHERE enabled = 1 AND auto_sync = 1
        AND (last_sync_at IS NULL OR last_sync_at + sync_interval_min * 60000 <= ?)
      ORDER BY last_sync_at IS NOT NULL, last_sync_at ASC, id ASC LIMIT 1`,
    [now],
  )[0];
  return row ?? null;
}

interface PatrolTarget {
  node: AirportNodeRow;
}

/**
 * The batches of one tick, mirroring the credential patrol's two quotas:
 *
 *  - half go to the nodes that have waited longest (silent rot is the failure nobody sees);
 *  - half go to `failing` nodes whose cooldown has expired (so a recovered node comes back
 *    without waiting for a full sweep).
 */
export function pickPatrolTargets(limit: number, now: number): PatrolTarget[] {
  const recent = queryAll<AirportNodeRow>(
    `SELECT n.* FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE n.enabled = 1 AND a.enabled = 1 AND n.health <> 'unsupported'
        AND n.health <> 'failing'
      ORDER BY n.last_checked_at IS NOT NULL, n.last_checked_at ASC, n.id ASC LIMIT ?`,
    [Math.max(1, Math.ceil(limit / 2))],
  );
  const retry = queryAll<AirportNodeRow>(
    `SELECT n.* FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE n.enabled = 1 AND a.enabled = 1 AND n.health = 'failing'
        AND (n.cooldown_until IS NULL OR n.cooldown_until <= ?)
      ORDER BY n.consecutive_failures ASC, n.last_checked_at ASC, n.id ASC LIMIT ?`,
    [now, Math.max(1, Math.floor(limit / 2))],
  );
  const seen = new Set<string>();
  const targets: PatrolTarget[] = [];
  for (const node of [...retry, ...recent]) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    targets.push({ node });
    if (targets.length >= limit) break;
  }
  return targets;
}

/**
 * Claim one node for this process.
 *
 * `changes = 0` means another instance (or an earlier tick that is still running) already took
 * it; the caller skips instead of probing the same node twice.
 */
export function claimNodeForProbe(nodeId: string, now: number, staleMs: number): boolean {
  const result = execute(
    `UPDATE airport_nodes SET last_checked_at = ? 
      WHERE id = ? AND (last_checked_at IS NULL OR last_checked_at < ?)`,
    [now, nodeId, now - staleMs],
  );
  return result.changes > 0;
}

/** Run the probes of one tick with a concurrency cap and a wall-clock budget. */
async function probeBatch(
  targets: readonly PatrolTarget[],
  options: {
    now: number;
    deadline: number;
    concurrency: number;
    probe: (node: AirportNodeRow) => Promise<NodeProbeResult>;
  },
): Promise<EgressPatrolSummary> {
  const summary = emptySummary();
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (Date.now() >= options.deadline) return;
      const target = targets[cursor];
      cursor += 1;
      if (!target) return;
      if (!claimNodeForProbe(target.node.id, options.now, 60_000)) {
        summary.skipped += 1;
        continue;
      }
      const result = await options.probe(target.node);
      summary.probed += 1;
      if (result.health === null) summary.skipped += 1;
      else if (result.ok) summary.ok += 1;
      else summary.failed += 1;
      recordProbeResult(target.node.id, result, 'patrol', options.now);
    }
  };
  const workers = Math.min(Math.max(1, options.concurrency), targets.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  summary.truncated = cursor < targets.length;
  return summary;
}

/**
 * One egress pass. Returns zeros (and touches nothing) when `AIRPORT_PATROL=off`, which also
 * switches the periodic sync off - the two are one feature and one switch.
 */
export async function runEgressPatrolTick(
  options: EgressPatrolOptions = {},
): Promise<EgressPatrolSummary> {
  const startedAt = Date.now();
  const now = options.now ?? startedAt;
  const summary = emptySummary();
  // C-3: repairing the runs a killed process left `running` must not depend on this switch.
  // The repair used to sit *after* the early return, so `AIRPORT_PATROL=off` left the airport
  // row saying "syncing" until the next manual sync - a state no operator can clear.
  clearStaleSyncRuns(now);
  if (getAirportPatrolMode() === 'off') return summary;
  const budgetMs = options.budgetMs ?? getAirportPatrolBudgetMs();
  const deadline = startedAt + budgetMs;

  if (getAirportSyncMode() === 'on') {
    const due = pickDueAirport(now);
    if (due) {
      try {
        const runSync = options.sync ??
        ((airportId: string) => syncAirport({ airportId, actor: 'patrol', now }));
        const report = await runSync(due.id);
        summary.synced += 1;
        if (report.status === 'failed') summary.syncError = report.error;
      } catch (error) {
        // A busy airport (manual sync in flight) is not an error worth reporting.
        summary.syncError = error instanceof Error ? error.message : 'sync failed';
      }
    }
  }

  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    summary.durationMs = Date.now() - startedAt;
    return summary;
  }
  const targets = pickPatrolTargets(getAirportPatrolBatch(), now);
  if (targets.length === 0) {
    summary.durationMs = Date.now() - startedAt;
    return summary;
  }
  const probes = await probeBatch(targets, {
    now,
    deadline,
    concurrency: options.concurrency ?? getAirportPatrolConcurrency(),
    probe: options.probe ?? ((node) => probeNode(node.id)),
  });
  summary.probed = probes.probed;
  summary.ok = probes.ok;
  summary.failed = probes.failed;
  summary.skipped = probes.skipped;
  summary.truncated = probes.truncated;
  summary.durationMs = Date.now() - startedAt;
  return summary;
}

/** "Test all" of one airport, as the console button runs it (`POST .../test`). */
export async function runAirportProbeNow(
  airportId: string,
  options: AirportProbeOptions = {},
): Promise<AirportProbeSummary> {
  return testAirportNodes(airportId, options);
}
