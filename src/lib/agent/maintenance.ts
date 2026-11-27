import { getAgentJobsMode } from '@/lib/env';
import { notifyBreakerOpen } from '@/lib/agent/alert';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { bookkeeping } from '@/lib/agent/bookkeeping';
import { loadAgentConfig } from '@/lib/agent/config';
import { pruneAudit } from '@/lib/agent/audit';
import { purgeEffect } from '@/lib/agent/effect/repository';
import { rollupAdoption } from '@/lib/agent/capability/adoption';
import { pruneCapabilityDaily } from '@/lib/agent/capability/stats';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { runGeneMaintenance } from '@/lib/agent/gene/maintenance';
import { purgeMemoryTombstones } from '@/lib/agent/memory/repository';
import { pendingReviews } from '@/lib/agent/reflection/pending';
import { pruneRuns } from '@/lib/agent/runs';
import { pruneUsage } from '@/lib/agent/usage';
import { execute } from '@/lib/db';
import { SKILL_LIMITS } from '@/lib/agent/limits';
import { pruneShareLinks } from '@/lib/agent/skills/shares';
import { pruneAllRevisions } from '@/lib/agent/skills/revisions';
import { pruneFinishedJobs, pruneInterruptedJobs } from '@/lib/agent/skills/import/jobs';
import { countOrphanRows, pruneSkillEvents, pruneSkillFetchEvents } from '@/lib/agent/skills/repository';
import { rollupSkillOutcomes } from '@/lib/agent/skills/outcomes';
import { pruneGraphEvents } from '@/lib/agent/graph/events';
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';
import { pruneAllRevisions as pruneGraphRevisions } from '@/lib/agent/graph/revisions';
import { pruneGraphUsage } from '@/lib/agent/graph/usage';
import { prunePlanJobs } from '@/lib/agent/graph/plan-jobs';
import { pruneGraphRuns } from '@/lib/agent/graph/runner';
import { closeStaleTraces, pruneTraces } from '@/lib/trace/store';

const BEAT_MS = 10 * 60_000;

/** First UTC day (`YYYY-MM-DD`) still inside the effect retention window. */
function retentionCutoffDay(now: number): string {
  return new Date(now - AGENT_LIMITS.effectRetentionDays * 86_400_000).toISOString().slice(0, 10);
}

export interface BeatResult {
  runsPruned: number;
  usagePruned: number;
  auditPruned: number;
  effectPurged: number;
  capabilityPruned: number;
  adoptionRows: number;
  /** (day, skill) rows the efficacy rollup rewrote; 0 when it failed or found nothing. */
  skillOutcomeRows: number;
  memoryTombstones: number;
  pendingSwept: number;
  genes: ReturnType<typeof runGeneMaintenance>;
  skillRevisionsTrimmed: number;
  skillSharesPruned: number;
  skillImportsInterrupted: number;
  skillImportsPruned: number;
  skillUsagePruned: number;
  skillEventsPruned: number;
  skillFetchTracesPruned: number;
  skillOrphans: number;
  /* ---- graph workflows (spec GW 4 item 92, AC-GW-37): five prunes, one per retention rule ---- */
  graphRevisionsTrimmed: number;
  graphEventsPruned: number;
  graphUsagePruned: number;
  graphPlanJobsPruned: number;
  graphRunsPruned: number;
  /* ---- request forensics (spec §6.4 / AC-21): expired traces and crash-orphaned rows ---- */
  tracesPruned: number;
  tracesClosedStale: number;
}

/**
 * Run one maintenance step without letting it take the rest of the beat down.
 *
 * `runMaintenanceBeat` returns one object literal, so a throwing property aborts every step
 * written after it (spec E R-06 / §4.1.4). The two rollups are derived data: losing one beat of
 * them costs nothing, while losing the prunes costs disk.
 */
function safely<T>(label: string, fallback: T, run: () => T): T {
  try {
    return run();
  } catch (error) {
    console.warn(`[agent] ${label} failed:`, error instanceof Error ? error.message : error);
    return fallback;
  }
}

/** One maintenance beat: retention, tombstones, gene upkeep, pending-review sweep, adoption. */
export function runMaintenanceBeat(now: number = Date.now()): BeatResult {
  const config = loadAgentConfig(now);
  return {
    runsPruned: pruneRuns(config.retention.runsDays, now),
    usagePruned: pruneUsage(AGENT_LIMITS.usageRetentionDays, now),
    auditPruned: pruneAudit(AGENT_LIMITS.auditRetentionDays, now),
    effectPurged: purgeEffect(AGENT_LIMITS.effectRetentionDays, now),
    capabilityPruned: pruneCapabilityDaily(retentionCutoffDay(now)),
    adoptionRows: safely('adoption rollup', 0, () => rollupAdoption(now)),
    // Order matters (spec E R-08): the rollup reads traces and injections, so it must be
    // evaluated BEFORE both prunes below. A trace at the edge of the three-day retention would
    // otherwise be deleted in the same beat that should have counted it - silently.
    skillOutcomeRows: safely('skill outcome rollup', 0, () => rollupSkillOutcomes(now)),
    memoryTombstones: purgeMemoryTombstones(now),
    pendingSwept: pendingReviews().sweep(now),
    skillRevisionsTrimmed: pruneSkillRevisions(),
    skillSharesPruned: pruneShareLinks(now),
    skillImportsInterrupted: pruneInterruptedJobs(now),
    skillImportsPruned: pruneFinishedJobs(now),
    skillUsagePruned: pruneSkillUsage(now),
    skillEventsPruned: pruneSkillEvents(SKILL_LIMITS.eventRetentionDays, now),
    skillFetchTracesPruned: pruneSkillFetchEvents(SKILL_LIMITS.fetchTraceDays, now),
    skillOrphans: countOrphanRows(),
    // Graph retention (spec GW §5): without these five lines the 180-day / 30-day / 20-version
    // promises are just words, which is exactly what AC-GW-37 was added to prevent.
    graphRevisionsTrimmed: safely('graph revision prune', 0, () =>
      pruneGraphRevisions(config.graph.revisionKeep),
    ),
    graphEventsPruned: safely('graph event prune', 0, () => pruneGraphEvents(GRAPH_LIMITS.eventRetentionDays, now)),
    graphUsagePruned: safely('graph usage prune', 0, () => pruneGraphUsage(GRAPH_LIMITS.usageRetentionDays, now)),
    graphPlanJobsPruned: safely('graph plan job prune', 0, () => prunePlanJobs(GRAPH_LIMITS.planJobRetentionDays, now)),
    graphRunsPruned: safely('graph run prune', 0, () => pruneGraphRuns(config.retention.runsDays, now)),
    // Expiry is per row (`expires_at`), batched 500 at a time so a beat never holds the
    // write lock long enough to stall live requests.
    tracesPruned: safely('trace prune', 0, () => pruneTraces(now)),
    // A row still `open` an hour later means the process died mid-capture (spec RV-14).
    tracesClosedStale: safely('trace stale close', 0, () => closeStaleTraces(now)),
    genes: runGeneMaintenance(now, {
      perUserCap: config.gene.perUserCap,
      staleDays: config.gene.staleDays,
    }),
  };
}

/** Keep the newest ten versions of every skill (spec SK 12.3). */
function pruneSkillRevisions(): number {
  return pruneAllRevisions(SKILL_LIMITS.revisionKeep);
}

/** Aggregates live 180 days: long enough for a quarter, short enough to stay small. */
function pruneSkillUsage(now: number): number {
  const cutoff = new Date(now - SKILL_LIMITS.usageRetentionDays * 86_400_000).toISOString().slice(0, 10);
  return execute('DELETE FROM skill_usage_daily WHERE day < ?', [cutoff]).changes;
}

let beatTimer: ReturnType<typeof setInterval> | null = null;
let beating = false;
let exitHooked = false;

function beat(): void {
  if (beating) return;
  beating = true;
  try {
    runMaintenanceBeat();
  } catch (error) {
    console.warn('[agent] maintenance beat failed:', error instanceof Error ? error.message : error);
  } finally {
    beating = false;
  }
}

function hookExitFlush(): void {
  if (exitHooked) return;
  exitHooked = true;
  const flush = (): void => {
    bookkeeping().flush();
  };
  process.once('SIGTERM', flush);
  process.once('beforeExit', flush);
}

/**
 * Called from `instrumentation.ts`. The bookkeeping buffer flushes by itself and is flushed on
 * shutdown on every host; the 10-minute maintenance beat only runs where `AGENT_JOBS` is on,
 * so a standby host never prunes or merges behind the primary's back.
 */
export function startAgentMaintenance(): void {
  hookExitFlush();
  fastBreaker().setOpenListener(notifyBreakerOpen);
  if (getAgentJobsMode() === 'off' || beatTimer) return;
  beatTimer = setInterval(beat, BEAT_MS);
  beatTimer.unref?.();
}

export function stopAgentMaintenanceForTests(): void {
  if (beatTimer) clearInterval(beatTimer);
  beatTimer = null;
}
