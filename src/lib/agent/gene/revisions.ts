import { execute, queryAll, queryOne } from '@/lib/db';
import { AGENT_LIMITS } from '@/lib/agent/limits';

export type RevisionActor = 'user' | 'learner' | 'maintenance';

export interface GeneRevision {
  revision: number;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: string[];
  actor: RevisionActor;
  createdAt: number;
}

interface RevisionRow {
  revision: number;
  name: string;
  purpose: string;
  trigger_text: string;
  body: string;
  tags_json: string;
  actor: RevisionActor;
  created_at: number;
}

export interface RevisionContent {
  revision: number;
  name: string;
  purpose: string;
  trigger: string;
  body: string;
  tags: readonly string[];
}

function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Snapshot one revision and trim to the newest ten. The insert selects from `agent_genes`
 * with the owner check, so a revision can never be attached to another user's gene.
 */
export function writeRevision(
  userId: string,
  geneId: string,
  content: RevisionContent,
  actor: RevisionActor,
  now: number,
): void {
  execute(
    `INSERT OR REPLACE INTO agent_gene_revisions
       (gene_id, revision, name, purpose, trigger_text, body, tags_json, actor, created_at)
     SELECT g.id, ?, ?, ?, ?, ?, ?, ?, ? FROM agent_genes g WHERE g.id = ? AND g.user_id = ?`,
    [
      content.revision,
      content.name,
      content.purpose,
      content.trigger,
      content.body,
      JSON.stringify(content.tags),
      actor,
      now,
      geneId,
      userId,
    ],
  );
  execute(
    `DELETE FROM agent_gene_revisions WHERE gene_id = ? AND revision <= ?
       AND EXISTS (SELECT 1 FROM agent_genes g WHERE g.id = gene_id AND g.user_id = ?)`,
    [geneId, content.revision - AGENT_LIMITS.geneRevisionKeep, userId],
  );
}

/** Newest first; empty for a gene the user does not own. */
export function listRevisions(userId: string, geneId: string): GeneRevision[] {
  return queryAll<RevisionRow>(
    `SELECT r.revision, r.name, r.purpose, r.trigger_text, r.body, r.tags_json, r.actor, r.created_at
       FROM agent_gene_revisions r JOIN agent_genes g ON g.id = r.gene_id AND g.user_id = ?
      WHERE r.gene_id = ? ORDER BY r.revision DESC LIMIT ?`,
    [userId, geneId, AGENT_LIMITS.geneRevisionKeep],
  ).map(toRevision);
}

export function getRevision(userId: string, geneId: string, revision: number): GeneRevision | null {
  const row = queryOne<RevisionRow>(
    `SELECT r.revision, r.name, r.purpose, r.trigger_text, r.body, r.tags_json, r.actor, r.created_at
       FROM agent_gene_revisions r JOIN agent_genes g ON g.id = r.gene_id AND g.user_id = ?
      WHERE r.gene_id = ? AND r.revision = ?`,
    [userId, geneId, revision],
  );
  return row ? toRevision(row) : null;
}

function toRevision(row: RevisionRow): GeneRevision {
  return {
    revision: Number(row.revision),
    name: row.name,
    purpose: row.purpose,
    trigger: row.trigger_text,
    body: row.body,
    tags: parseTags(row.tags_json),
    actor: row.actor,
    createdAt: Number(row.created_at),
  };
}
