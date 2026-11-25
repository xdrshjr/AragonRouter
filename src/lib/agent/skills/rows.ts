import type { AgentTier } from '@/lib/agent/types';
import type {
  Skill,
  SkillRevision,
  SkillRevisionActor,
  SkillScopeKind,
  SkillShare,
  SkillShareState,
  SkillSource,
  SkillStatus,
} from '@/lib/agent/skills/types';

/** One `platform_skills` row exactly as SQLite returns it. */
export interface SkillRow {
  id: string;
  scope: SkillScopeKind;
  owner_user_id: string | null;
  slug: string;
  name: string;
  description: string;
  when_to_use: string;
  body: string;
  frontmatter_json: string;
  license: string | null;
  status: SkillStatus;
  enabled: number;
  pinned: number;
  share_state: SkillShareState;
  tags_json: string;
  models_json: string | null;
  tiers_json: string | null;
  source: SkillSource;
  source_url: string | null;
  revision: number;
  fingerprint: string;
  vec: string | null;
  bytes: number;
  served_count: number;
  fetched_count: number;
  helped_count: number;
  misleading_count: number;
  needs_review: number;
  created_by: string;
  published_by: string | null;
  published_at: number | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

/** A JSON column: a damaged row reads as the fallback instead of failing the request. */
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw.length === 0) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed === null ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

function parseStringList(raw: string | null): string[] | null {
  if (raw === null) return null;
  const parsed = parseJson<unknown>(raw, []);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
}

function parseTiers(raw: string | null): AgentTier[] | null {
  const list = parseStringList(raw);
  if (list === null) return null;
  const tiers: AgentTier[] = [];
  for (const item of list) {
    if (item === 'basic' || item === 'standard' || item === 'premium') tiers.push(item);
  }
  return tiers;
}

/** The stored row as the domain reads it: JSON parsed, integers turned into booleans. */
export function toSkill(row: SkillRow): Skill {
  return {
    id: row.id,
    scope: row.scope,
    ownerUserId: row.owner_user_id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    whenToUse: row.when_to_use,
    body: row.body,
    frontmatter: parseJson<Record<string, unknown>>(row.frontmatter_json, {}),
    license: row.license,
    status: row.status,
    enabled: Number(row.enabled) === 1,
    pinned: Number(row.pinned) === 1,
    shareState: row.share_state,
    tags: parseStringList(row.tags_json) ?? [],
    models: parseStringList(row.models_json),
    tiers: parseTiers(row.tiers_json),
    source: row.source,
    sourceUrl: row.source_url,
    revision: Number(row.revision),
    fingerprint: row.fingerprint,
    bytes: Number(row.bytes),
    servedCount: Number(row.served_count),
    fetchedCount: Number(row.fetched_count),
    helpedCount: Number(row.helped_count ?? 0),
    misleadingCount: Number(row.misleading_count ?? 0),
    needsReview: Number(row.needs_review ?? 0) === 1,
    createdBy: row.created_by,
    publishedBy: row.published_by,
    publishedAt: row.published_at === null ? null : Number(row.published_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: row.archived_at === null ? null : Number(row.archived_at),
  };
}

export interface SkillRevisionRow {
  skill_id: string;
  revision: number;
  name: string;
  description: string;
  when_to_use: string;
  body: string;
  frontmatter_json: string;
  tags_json: string;
  models_json: string | null;
  tiers_json: string | null;
  actor: SkillRevisionActor;
  note: string;
  created_at: number;
}

export function toRevision(row: SkillRevisionRow): SkillRevision {
  return {
    skillId: row.skill_id,
    revision: Number(row.revision),
    name: row.name,
    description: row.description,
    whenToUse: row.when_to_use,
    body: row.body,
    frontmatter: parseJson<Record<string, unknown>>(row.frontmatter_json, {}),
    tags: parseStringList(row.tags_json) ?? [],
    models: parseStringList(row.models_json),
    tiers: parseTiers(row.tiers_json),
    actor: row.actor,
    note: row.note,
    createdAt: Number(row.created_at),
  };
}

export interface SkillFileRow {
  skill_id: string;
  path: string;
  content: string;
  bytes: number;
  sha256: string;
  created_at: number;
  updated_at: number;
}

export interface SkillShareRow {
  id: string;
  skill_id: string;
  token_hash: string;
  token_hint: string;
  created_by: string;
  expires_at: number;
  max_uses: number | null;
  uses: number;
  revoked_at: number | null;
  last_used_at: number | null;
  created_at: number;
}

export function toShare(row: SkillShareRow): SkillShare {
  return {
    id: row.id,
    skillId: row.skill_id,
    tokenHint: row.token_hint,
    createdBy: row.created_by,
    expiresAt: Number(row.expires_at),
    maxUses: row.max_uses === null ? null : Number(row.max_uses),
    uses: Number(row.uses),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    lastUsedAt: row.last_used_at === null ? null : Number(row.last_used_at),
    createdAt: Number(row.created_at),
  };
}

export interface SkillImportJobRow {
  id: string;
  user_id: string;
  url: string;
  url_host: string;
  status: string;
  source_chars: number;
  fetched_bytes: number;
  content_type: string | null;
  draft_json: string | null;
  model_label: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  error_code: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
  applied_skill_id: string | null;
}
