import { queryOne } from '@/lib/db';
import type {
  Gene,
  GeneStatus,
  GeneTrust,
  GeneType,
  LearnSignalKind,
  ScopeKind,
} from '@/lib/agent/types';

export interface GeneRow {
  id: string;
  user_id: string;
  scope_kind: ScopeKind;
  scope_key: string | null;
  type: GeneType;
  status: GeneStatus;
  trust: GeneTrust;
  pinned: number;
  name: string;
  purpose: string;
  trigger_text: string;
  body: string;
  tags_json: string;
  revision: number;
  fingerprint: string;
  vec: string | null;
  served_count: number;
  helped_count: number;
  misleading_count: number;
  reinforced_count: number;
  last_served_at: number | null;
  needs_review: number;
  probation_until: number | null;
  why: string | null;
  signal: LearnSignalKind | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  /** The skill this gene was promoted into (spec E §4.5); NULL on every other gene. */
  promoted_skill_id: string | null;
}

function parseTags(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

function numOrNull(value: number | null): number | null {
  return value === null || value === undefined ? null : Number(value);
}

export function toGene(row: GeneRow): Gene {
  return {
    id: row.id,
    userId: row.user_id,
    scopeKind: row.scope_kind,
    scopeKey: row.scope_key,
    type: row.type,
    status: row.status,
    trust: row.trust,
    pinned: Number(row.pinned) === 1,
    name: row.name,
    purpose: row.purpose,
    trigger: row.trigger_text,
    body: row.body,
    tags: parseTags(row.tags_json),
    revision: Number(row.revision),
    fingerprint: row.fingerprint,
    stats: {
      served: Number(row.served_count),
      helped: Number(row.helped_count),
      misleading: Number(row.misleading_count),
      reinforced: Number(row.reinforced_count),
      lastServedAt: numOrNull(row.last_served_at),
    },
    needsReview: Number(row.needs_review) === 1,
    probationUntil: numOrNull(row.probation_until),
    why: row.why,
    signal: row.signal,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: numOrNull(row.archived_at),
    promotedSkillId: row.promoted_skill_id ?? null,
  };
}

/** Owner-scoped read of one gene row. */
export function readGeneRow(userId: string, id: string): GeneRow | undefined {
  return queryOne<GeneRow>('SELECT * FROM agent_genes WHERE id = ? AND user_id = ?', [id, userId]);
}

export interface FingerprintScope {
  scopeKind: ScopeKind;
  scopeKey: string | null;
}

/** The live (candidate or published) gene with this identity in this scope, if any. */
export function findLiveByFingerprint(
  userId: string,
  scope: FingerprintScope,
  fingerprint: string,
  excludeId?: string,
): GeneRow | undefined {
  return queryOne<GeneRow>(
    `SELECT * FROM agent_genes WHERE user_id = ? AND scope_kind = ?
       AND ifnull(scope_key, '') = ? AND fingerprint = ?
       AND status IN ('candidate', 'published') AND id != ?`,
    [userId, scope.scopeKind, scope.scopeKey ?? '', fingerprint, excludeId ?? ''],
  );
}

/** A recent `rejected` tombstone with this identity: the user refused it already. */
export function findTombstoneByFingerprint(
  userId: string,
  scope: FingerprintScope,
  fingerprint: string,
  since: number,
): boolean {
  const row = queryOne<{ id: string }>(
    `SELECT id FROM agent_genes WHERE user_id = ? AND scope_kind = ?
       AND ifnull(scope_key, '') = ? AND fingerprint = ?
       AND status = 'rejected' AND updated_at >= ?`,
    [userId, scope.scopeKind, scope.scopeKey ?? '', fingerprint, since],
  );
  return row !== undefined;
}
