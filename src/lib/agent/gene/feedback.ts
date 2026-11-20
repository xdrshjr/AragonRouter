import { execute, withTransaction } from '@/lib/db';
import { conflictError, notFoundError } from '@/lib/agent/errors';
import { geneIndex } from '@/lib/agent/gene/index-cache';
import { getGene, setGeneStatus } from '@/lib/agent/gene/repository';
import type { Gene, GeneStats } from '@/lib/agent/types';

export type GeneFeedbackKind = 'helped' | 'misleading' | 'not_applicable' | 'outdated';

export const MISLEADING_ARCHIVE_THRESHOLD = 2;

export interface FeedbackResult {
  gene: Gene;
  /** True when probation judged the gene misleading and archived it. */
  autoArchived: boolean;
}

function bump(userId: string, id: string, column: 'helped_count' | 'misleading_count', now: number): void {
  execute(
    `UPDATE agent_genes SET ${column} = ${column} + 1, updated_at = ? WHERE id = ? AND user_id = ?`,
    [now, id, userId],
  );
}

function shouldArchive(gene: Gene, now: number): boolean {
  return (
    gene.status === 'published' &&
    gene.trust === 'agent' &&
    gene.probationUntil !== null &&
    gene.probationUntil > now &&
    gene.stats.misleading >= MISLEADING_ARCHIVE_THRESHOLD
  );
}

/** Move a published gene back to the inbox flagged for review (`outdated`). */
function markOutdated(userId: string, gene: Gene, now: number): void {
  if (gene.status !== 'published') throw conflictError('only a published gene can be outdated');
  execute(
    "UPDATE agent_genes SET status = 'candidate', needs_review = 1, updated_at = ? WHERE id = ? AND user_id = ?",
    [now, gene.id, userId],
  );
}

/** Apply user feedback (or a learner-detected correction) to one gene (spec 5.8.4). */
export function applyGeneFeedbackDetailed(
  userId: string,
  id: string,
  kind: GeneFeedbackKind,
  now: number = Date.now(),
): FeedbackResult {
  return withTransaction(() => {
    const gene = getGene(userId, id);
    if (!gene) throw notFoundError('gene');
    let autoArchived = false;
    if (kind === 'helped') bump(userId, id, 'helped_count', now);
    if (kind === 'outdated') markOutdated(userId, gene, now);
    if (kind === 'misleading') {
      bump(userId, id, 'misleading_count', now);
      const fresh = getGene(userId, id) as Gene;
      if (shouldArchive(fresh, now)) {
        setGeneStatus(userId, id, 'archived', { actor: 'maintenance', now });
        autoArchived = true;
      }
    }
    geneIndex.bump(userId);
    return { gene: getGene(userId, id) as Gene, autoArchived };
  });
}

export function applyGeneFeedback(
  userId: string,
  id: string,
  kind: GeneFeedbackKind,
  now: number = Date.now(),
): GeneStats {
  return applyGeneFeedbackDetailed(userId, id, kind, now).gene.stats;
}
