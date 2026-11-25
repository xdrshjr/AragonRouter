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
import { countOrphanRows, pruneSkillEvents } from '@/lib/agent/skills/repository';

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
  memoryTombstones: number;
  pendingSwept: number;
  genes: ReturnType<typeof runGeneMaintenance>;
  skillRevisionsTrimmed: number;
  skillSharesPruned: number;
  skillImportsInterrupted: number;
  skillImportsPruned: number;
  skillUsagePruned: number;
  skillEventsPruned: number;
  skillOrphans: number;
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
    adoptionRows: rollupAdoption(now),
    memoryTombstones: purgeMemoryTombstones(now),
    pendingSwept: pendingReviews().sweep(now),
    skillRevisionsTrimmed: pruneSkillRevisions(),
    skillSharesPruned: pruneShareLinks(now),
    skillImportsInterrupted: pruneInterruptedJobs(now),
    skillImportsPruned: pruneFinishedJobs(now),
    skillUsagePruned: pruneSkillUsage(now),
    skillEventsPruned: pruneSkillEvents(SKILL_LIMITS.eventRetentionDays, now),
    skillOrphans: countOrphanRows(),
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
