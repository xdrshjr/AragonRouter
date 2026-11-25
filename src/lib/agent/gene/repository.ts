import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { AgentError, conflictError, notFoundError } from '@/lib/agent/errors';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { newGeneId } from '@/lib/agent/ids';
import { clampLimit, decodeKeyset, decodeOffset, encodeKeyset, encodeOffset, likePattern } from '@/lib/agent/paging';
import { cleanGeneInput, type CleanGene, type GeneInput } from '@/lib/agent/gene/validate';
import { embed, encodeVec } from '@/lib/agent/gene/hashvec';
import { geneIndex } from '@/lib/agent/gene/index-cache';
import {
  getRevision,
  listRevisions,
  writeRevision,
  type GeneRevision,
  type RevisionActor,
} from '@/lib/agent/gene/revisions';
import {
  findLiveByFingerprint,
  readGeneRow,
  toGene,
  type FingerprintScope,
  type GeneRow,
} from '@/lib/agent/gene/rows';
import type { Gene, GeneStatus, GeneTrust, GeneType, ScopeKind } from '@/lib/agent/types';

export { findLiveByFingerprint, findTombstoneByFingerprint } from '@/lib/agent/gene/rows';

export interface CreateGeneContext {
  limits: { perUserCap: number };
  actor: RevisionActor;
  now?: number;
  /** Defaults to `published`; the learner passes `candidate`. */
  status?: 'published' | 'candidate';
  /** Defaults to `human` for a user and `agent` for the learner. */
  trust?: GeneTrust;
  probationUntil?: number | null;
}

function vecOf(clean: CleanGene): string {
  const text = `${clean.name} ${clean.purpose} ${clean.trigger} ${clean.tags.join(' ')} ${clean.body}`;
  return encodeVec(embed(text));
}

function assertNoClash(
  userId: string,
  identity: FingerprintScope & { fingerprint: string },
  excludeId?: string,
): void {
  if (findLiveByFingerprint(userId, identity, identity.fingerprint, excludeId)) {
    throw conflictError('a gene with the same name and trigger already exists');
  }
}

export function countGenes(userId: string, status: GeneStatus): number {
  const row = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM agent_genes WHERE user_id = ? AND status = ?',
    [userId, status],
  );
  return Number(row?.n ?? 0);
}

function dropOldestCandidates(userId: string, keep: number): void {
  execute(
    `DELETE FROM agent_genes WHERE user_id = ? AND status = 'candidate' AND id NOT IN
       (SELECT id FROM agent_genes WHERE user_id = ? AND status = 'candidate'
         ORDER BY updated_at DESC, id DESC LIMIT ?)`,
    [userId, userId, keep],
  );
}

function assertCapacity(userId: string, status: GeneStatus, perUserCap: number): void {
  if (status === 'published' && countGenes(userId, 'published') >= perUserCap) {
    throw new AgentError('AGENT_LIMIT_REACHED', 'the published gene limit is reached', {
      limit: perUserCap,
    });
  }
}

/** Create a gene (published by default) and its first revision. */
export function createGene(userId: string, input: GeneInput, ctx: CreateGeneContext): Gene {
  const clean = cleanGeneInput(input);
  const now = ctx.now ?? Date.now();
  const status = ctx.status ?? 'published';
  const trust = ctx.trust ?? (ctx.actor === 'learner' ? 'agent' : 'human');
  return withTransaction(() => {
    assertNoClash(userId, clean);
    assertCapacity(userId, status, ctx.limits.perUserCap);
    const id = newGeneId();
    execute(
      `INSERT INTO agent_genes (id, user_id, scope_kind, scope_key, type, status, trust, pinned,
         name, purpose, trigger_text, body, tags_json, revision, fingerprint, vec, probation_until,
         why, signal, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, userId, clean.scopeKind, clean.scopeKey, clean.type, status, trust,
        clean.pinned ? 1 : 0, clean.name, clean.purpose, clean.trigger, clean.body,
        JSON.stringify(clean.tags), clean.fingerprint, vecOf(clean), ctx.probationUntil ?? null,
        clean.why, clean.signal, now, now,
      ],
    );
    writeRevision(userId, id, { revision: 1, ...clean }, ctx.actor, now);
    if (status === 'candidate') dropOldestCandidates(userId, AGENT_LIMITS.candidateGeneCap);
    geneIndex.bump(userId);
    return getGeneOrThrow(userId, id);
  });
}

export function getGene(userId: string, id: string): Gene | null {
  const row = readGeneRow(userId, id);
  return row ? toGene(row) : null;
}

function getGeneOrThrow(userId: string, id: string): Gene {
  const gene = getGene(userId, id);
  if (!gene) throw notFoundError('gene');
  return gene;
}

export interface GenePatch {
  name?: string;
  purpose?: string;
  trigger?: string;
  body?: string;
  tags?: string[];
  pinned?: boolean;
  scope?: { kind: ScopeKind; keyId?: string | null };
}

export interface UpdateGeneContext {
  actor: RevisionActor;
  expectedRevision?: number;
  now?: number;
}

function mergeInput(gene: Gene, patch: GenePatch): GeneInput {
  return {
    type: gene.type,
    name: patch.name ?? gene.name,
    purpose: patch.purpose ?? gene.purpose,
    trigger: patch.trigger ?? gene.trigger,
    body: patch.body ?? gene.body,
    tags: patch.tags ?? gene.tags,
    pinned: patch.pinned ?? gene.pinned,
    scope: patch.scope ?? { kind: gene.scopeKind, keyId: gene.scopeKey },
    why: gene.why,
    signal: gene.signal,
  };
}

function contentChanged(gene: Gene, clean: CleanGene): boolean {
  return (
    gene.name !== clean.name || gene.purpose !== clean.purpose || gene.trigger !== clean.trigger ||
    gene.body !== clean.body || JSON.stringify(gene.tags) !== JSON.stringify(clean.tags)
  );
}

/** Edit a gene. A content change writes a new revision; `expectedRevision` is optimistic locking. */
export function updateGene(userId: string, id: string, patch: GenePatch, ctx: UpdateGeneContext): Gene {
  const now = ctx.now ?? Date.now();
  return withTransaction(() => {
    const gene = getGeneOrThrow(userId, id);
    if (gene.status === 'rejected') throw conflictError('a rejected gene cannot be edited');
    if (ctx.expectedRevision !== undefined && ctx.expectedRevision !== gene.revision) {
      throw conflictError('the gene was changed elsewhere');
    }
    const clean = cleanGeneInput(mergeInput(gene, patch));
    const live = gene.status === 'candidate' || gene.status === 'published';
    if (live) assertNoClash(userId, clean, id);
    const changed = contentChanged(gene, clean);
    const revision = changed ? gene.revision + 1 : gene.revision;
    execute(
      `UPDATE agent_genes SET scope_kind = ?, scope_key = ?, pinned = ?, name = ?, purpose = ?,
         trigger_text = ?, body = ?, tags_json = ?, revision = ?, fingerprint = ?, vec = ?,
         needs_review = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
      [
        clean.scopeKind, clean.scopeKey, clean.pinned ? 1 : 0, clean.name, clean.purpose,
        clean.trigger, clean.body, JSON.stringify(clean.tags), revision, clean.fingerprint,
        vecOf(clean), changed ? 0 : gene.needsReview ? 1 : 0, now, id, userId,
      ],
    );
    if (changed) writeRevision(userId, id, { revision, ...clean }, ctx.actor, now);
    geneIndex.bump(userId);
    return getGeneOrThrow(userId, id);
  });
}

/** Restore an older revision as a new revision (history is never rewritten). */
export function rollbackGene(userId: string, id: string, revision: number, ctx: UpdateGeneContext): Gene {
  const target = getRevision(userId, id, revision);
  if (!target) throw notFoundError('revision');
  return updateGene(
    userId,
    id,
    { name: target.name, purpose: target.purpose, trigger: target.trigger, body: target.body, tags: target.tags },
    ctx,
  );
}

export function listGeneRevisions(userId: string, id: string): GeneRevision[] {
  getGeneOrThrow(userId, id);
  return listRevisions(userId, id);
}

/**
 * Remember which skill a gene became (spec E §4.5.2-8).
 *
 * Owner-scoped like every other write here: a foreign gene id matches no row and changes
 * nothing, so a caller cannot mark somebody else's gene as promoted.
 *
 * @returns the number of rows changed (0 when the gene is not this user's)
 */
export function setGenePromotedSkill(userId: string, id: string, skillId: string): number {
  return execute('UPDATE agent_genes SET promoted_skill_id = ?, updated_at = ? WHERE id = ? AND user_id = ?', [
    skillId,
    Date.now(),
    id,
    userId,
  ]).changes;
}

export function deleteGene(userId: string, id: string): void {
  const changes = execute('DELETE FROM agent_genes WHERE id = ? AND user_id = ?', [id, userId]).changes;
  if (changes === 0) throw notFoundError('gene');
  geneIndex.bump(userId);
}

export interface StatusContext {
  actor: RevisionActor;
  now?: number;
  /** Enforced when the move publishes a gene. */
  perUserCap?: number;
}

const TRANSITIONS: Readonly<Record<GeneStatus, readonly GeneStatus[]>> = {
  candidate: ['published', 'rejected'],
  published: ['archived'],
  archived: ['published'],
  rejected: [],
};

/** Move a gene along the lifecycle of spec 5.8.2; anything else is `AGENT_CONFLICT`. */
export function setGeneStatus(userId: string, id: string, to: GeneStatus, ctx: StatusContext): Gene {
  const now = ctx.now ?? Date.now();
  return withTransaction(() => {
    const gene = getGeneOrThrow(userId, id);
    if (!TRANSITIONS[gene.status].includes(to)) {
      throw conflictError(`a ${gene.status} gene cannot become ${to}`);
    }
    if (to === 'published') {
      assertNoClash(userId, gene, id);
      assertCapacity(userId, to, ctx.perUserCap ?? Number.MAX_SAFE_INTEGER);
    }
    const marked = to === 'archived' || to === 'rejected';
    execute(
      `UPDATE agent_genes SET status = ?, archived_at = ?, probation_until = ?, needs_review = ?,
         updated_at = ? WHERE id = ? AND user_id = ?`,
      [
        to,
        marked ? now : null,
        to === 'published' ? null : gene.probationUntil,
        to === 'published' ? 0 : gene.needsReview ? 1 : 0,
        now,
        id,
        userId,
      ],
    );
    geneIndex.bump(userId);
    return getGeneOrThrow(userId, id);
  });
}

export interface ListGenesOptions {
  status?: GeneStatus;
  type?: GeneType;
  scope?: { kind: ScopeKind; keyId?: string | null };
  q?: string;
  sort?: 'updated' | 'served' | 'score';
  limit?: number;
  cursor?: string | null;
}

export interface GenePage {
  rows: Gene[];
  nextCursor: string | null;
}

function listFilters(userId: string, o: ListGenesOptions): { where: string[]; params: (string | number)[] } {
  const where = ['user_id = ?'];
  const params: (string | number)[] = [userId];
  if (o.status) {
    where.push('status = ?');
    params.push(o.status);
  } else {
    where.push("status != 'rejected'");
  }
  if (o.type) {
    where.push('type = ?');
    params.push(o.type);
  }
  if (o.scope) {
    where.push('scope_kind = ?');
    params.push(o.scope.kind);
    if (o.scope.kind === 'key' && o.scope.keyId) {
      where.push('scope_key = ?');
      params.push(o.scope.keyId);
    }
  }
  if (o.q?.trim()) {
    const like = likePattern(o.q.trim());
    where.push("(name LIKE ? ESCAPE '\\' OR purpose LIKE ? ESCAPE '\\' OR trigger_text LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  return { where, params };
}

const SORTS = {
  updated: 'updated_at DESC, id DESC',
  served: 'served_count DESC, updated_at DESC, id DESC',
  score: '(helped_count - 2 * misleading_count + reinforced_count) DESC, updated_at DESC, id DESC',
} as const;

/** Owner-scoped page. `updated` sort uses a keyset cursor, the others an offset cursor. */
export function listGenes(userId: string, options: ListGenesOptions = {}): GenePage {
  const limit = clampLimit(options.limit);
  const sort = options.sort ?? 'updated';
  const { where, params } = listFilters(userId, options);
  let offset = 0;
  if (sort === 'updated') {
    const keyset = decodeKeyset(options.cursor);
    if (keyset) {
      where.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
      params.push(keyset.at, keyset.at, keyset.id);
    }
  } else {
    offset = decodeOffset(options.cursor);
  }
  const rows = queryAll<GeneRow>(
    `SELECT * FROM agent_genes WHERE ${where.join(' AND ')} ORDER BY ${SORTS[sort]} LIMIT ? OFFSET ?`,
    [...params, limit + 1, offset],
  ).map(toGene);
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const next = !more || !last ? null : sort === 'updated'
    ? encodeKeyset({ at: last.updatedAt, id: last.id })
    : encodeOffset(offset + limit);
  return { rows: page, nextCursor: next };
}

export function countGenesByStatus(userId: string): { published: number; candidate: number; archived: number } {
  const counts = { published: 0, candidate: 0, archived: 0 };
  const rows = queryAll<{ status: GeneStatus; n: number }>(
    'SELECT status, COUNT(*) AS n FROM agent_genes WHERE user_id = ? GROUP BY status',
    [userId],
  );
  for (const row of rows) {
    if (row.status in counts) counts[row.status as keyof typeof counts] = Number(row.n);
  }
  return counts;
}

/** Published genes, newest first, for the retrieval index. */
export function listPublishedForIndex(userId: string, cap: number): GeneRow[] {
  return queryAll<GeneRow>(
    "SELECT * FROM agent_genes WHERE user_id = ? AND status = 'published' ORDER BY updated_at DESC LIMIT ?",
    [userId, cap],
  );
}

export function bumpReinforced(userId: string, id: string, now: number = Date.now()): void {
  execute(
    'UPDATE agent_genes SET reinforced_count = reinforced_count + 1, updated_at = ? WHERE id = ? AND user_id = ?',
    [now, id, userId],
  );
  geneIndex.bump(userId);
}

export function eraseGenes(userId: string): number {
  const removed = execute('DELETE FROM agent_genes WHERE user_id = ?', [userId]).changes;
  geneIndex.bump(userId);
  return removed;
}

export interface GeneExport {
  gene: Gene;
  revisions: GeneRevision[];
}

export function exportGenes(userId: string): GeneExport[] {
  const rows = queryAll<GeneRow>('SELECT * FROM agent_genes WHERE user_id = ? ORDER BY created_at', [userId]);
  return rows.map((row) => ({ gene: toGene(row), revisions: listRevisions(userId, row.id) }));
}
