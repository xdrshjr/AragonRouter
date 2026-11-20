import { execute, queryAll } from '@/lib/db';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { geneIndex } from '@/lib/agent/gene/index-cache';
import { toGene, type GeneRow } from '@/lib/agent/gene/rows';
import { purgeMemoryTombstones } from '@/lib/agent/memory/repository';
import { insertRun } from '@/lib/agent/runs';
import { jaccard } from '@/lib/agent/text';
import type { Gene } from '@/lib/agent/types';

const DAY_MS = 86_400_000;
const MERGE_THRESHOLD = 0.85;

export interface MaintenanceConfig {
  perUserCap: number;
  staleDays: number;
}

export interface MaintenanceResult {
  merged: number;
  capped: number;
  stale: number;
  probationArchived: number;
  tombstonesPurged: number;
  rekeyed: number;
}

function archive(userId: string, id: string, now: number): void {
  execute(
    "UPDATE agent_genes SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ? AND user_id = ?",
    [now, now, id, userId],
  );
  geneIndex.bump(userId);
}

function note(gene: Gene, reason: string, now: number, extra: Record<string, unknown> = {}): void {
  insertRun({
    userId: gene.userId,
    kind: 'maintenance',
    status: 'ok',
    reason,
    detail: { geneId: gene.id, ...extra },
    createdAt: now,
  });
}

function rows(sql: string, params: (string | number)[]): Gene[] {
  return queryAll<GeneRow>(sql, params).map(toGene);
}

/** (1) Merge near-duplicates in one user's published set: keep the newer, sum the counters. */
function mergeDuplicates(published: Gene[], now: number): number {
  let merged = 0;
  const gone = new Set<string>();
  const sorted = [...published].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const [i, keeper] of sorted.entries()) {
    if (gone.has(keeper.id)) continue;
    for (const other of sorted.slice(i + 1)) {
      const sameShape =
        !gone.has(other.id) && other.type === keeper.type &&
        other.scopeKind === keeper.scopeKind && other.scopeKey === keeper.scopeKey;
      const text = (g: Gene) => `${g.name} ${g.trigger} ${g.body}`;
      if (!sameShape || jaccard(text(keeper), text(other)) < MERGE_THRESHOLD) continue;
      execute(
        `UPDATE agent_genes SET served_count = served_count + ?, helped_count = helped_count + ?,
           misleading_count = misleading_count + ?, reinforced_count = reinforced_count + ?
         WHERE id = ? AND user_id = ?`,
        [other.stats.served, other.stats.helped, other.stats.misleading, other.stats.reinforced + 1, keeper.id, keeper.userId],
      );
      archive(other.userId, other.id, now);
      note(other, 'merged', now, { into: keeper.id });
      gone.add(other.id);
      merged += 1;
    }
  }
  return merged;
}

function mergeStep(now: number): number {
  const users = queryAll<{ user_id: string }>(
    "SELECT user_id FROM agent_genes WHERE status = 'published' GROUP BY user_id HAVING COUNT(*) > 1 LIMIT 50",
  );
  let budget = AGENT_LIMITS.maintenanceBatch;
  let merged = 0;
  for (const { user_id: userId } of users) {
    if (budget <= 0) break;
    const published = rows(
      "SELECT * FROM agent_genes WHERE user_id = ? AND status = 'published' ORDER BY updated_at DESC LIMIT ?",
      [userId, budget],
    );
    budget -= published.length;
    merged += mergeDuplicates(published, now);
  }
  return merged;
}

/** (2) Cap: drop the oldest candidates beyond 50, archive the weakest unpinned published beyond the cap. */
function capStep(cfg: MaintenanceConfig, now: number): number {
  let capped = 0;
  const heavy = queryAll<{ user_id: string; n: number }>(
    `SELECT user_id, COUNT(*) AS n FROM agent_genes WHERE status = 'published'
       GROUP BY user_id HAVING COUNT(*) > ? LIMIT 50`,
    [cfg.perUserCap],
  );
  for (const { user_id: userId, n } of heavy) {
    const weakest = rows(
      `SELECT * FROM agent_genes WHERE user_id = ? AND status = 'published' AND pinned = 0
         ORDER BY (helped_count - 2 * misleading_count + 0.5 * reinforced_count) ASC, updated_at ASC LIMIT ?`,
      [userId, Math.min(Number(n) - cfg.perUserCap, AGENT_LIMITS.maintenanceBatch)],
    );
    for (const gene of weakest) {
      archive(userId, gene.id, now);
      note(gene, 'capped', now);
      capped += 1;
    }
  }
  const overflow = execute(
    `DELETE FROM agent_genes WHERE status = 'candidate' AND id IN (
       SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at DESC, id DESC) AS rn
         FROM agent_genes WHERE status = 'candidate') WHERE rn > ?)`,
    [AGENT_LIMITS.candidateGeneCap],
  ).changes;
  return capped + overflow;
}

/** (3) Archive published, unpinned genes nobody used or praised for `staleDays`. */
function staleStep(cfg: MaintenanceConfig, now: number): number {
  const cutoff = now - cfg.staleDays * DAY_MS;
  const stale = rows(
    `SELECT * FROM agent_genes WHERE status = 'published' AND pinned = 0 AND helped_count = 0
       AND COALESCE(last_served_at, updated_at) < ? ORDER BY updated_at ASC LIMIT ?`,
    [cutoff, AGENT_LIMITS.maintenanceBatch],
  );
  for (const gene of stale) {
    archive(gene.userId, gene.id, now);
    note(gene, 'stale_archived', now);
  }
  return stale.length;
}

/** (4) Probation: archive misleading auto-published genes, then settle the expired ones. */
function probationStep(now: number): number {
  const bad = rows(
    `SELECT * FROM agent_genes WHERE status = 'published' AND trust = 'agent' AND probation_until > ?
       AND misleading_count >= 2 LIMIT ?`,
    [now, AGENT_LIMITS.maintenanceBatch],
  );
  for (const gene of bad) {
    archive(gene.userId, gene.id, now);
    note(gene, 'probation_archived', now);
  }
  execute(
    'UPDATE agent_genes SET probation_until = NULL WHERE probation_until IS NOT NULL AND probation_until <= ?',
    [now],
  );
  return bad.length;
}

/** (5) Forget rejected tombstones after 30 days (genes and memories). */
function tombstoneStep(now: number): number {
  const genes = execute("DELETE FROM agent_genes WHERE status = 'rejected' AND updated_at < ?", [
    now - AGENT_LIMITS.tombstoneDays * DAY_MS,
  ]).changes;
  return genes + purgeMemoryTombstones(now);
}

/** (6) A key scope whose key was revoked for 30+ days (or is gone) moves to the user scope. */
function rekeyStep(now: number): number {
  const orphans = rows(
    `SELECT g.* FROM agent_genes g LEFT JOIN api_keys k ON k.id = g.scope_key
      WHERE g.scope_kind = 'key' AND g.status IN ('candidate', 'published')
        AND (k.id IS NULL OR (k.revoked_at IS NOT NULL AND k.revoked_at < ?)) LIMIT ?`,
    [now - AGENT_LIMITS.tombstoneDays * DAY_MS, AGENT_LIMITS.maintenanceBatch],
  );
  for (const gene of orphans) {
    try {
      execute(
        `UPDATE agent_genes SET scope_kind = 'user', scope_key = NULL, status = 'candidate', updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [now, gene.id, gene.userId],
      );
    } catch {
      archive(gene.userId, gene.id, now);
    }
    geneIndex.bump(gene.userId);
    note(gene, 'rekeyed', now);
  }
  return orphans.length;
}

/** One maintenance beat over genes (and memory tombstones); each step touches <= 500 rows. */
export function runGeneMaintenance(now: number, cfg: MaintenanceConfig): MaintenanceResult {
  return {
    merged: mergeStep(now),
    capped: capStep(cfg, now),
    stale: staleStep(cfg, now),
    probationArchived: probationStep(now),
    tombstonesPurged: tombstoneStep(now),
    rekeyed: rekeyStep(now),
  };
}
