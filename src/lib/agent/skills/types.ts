/**
 * Shared domain types of the platform skill library (spec `platform-skill-library` §4, §5).
 *
 * A skill is data the platform owns, not code: the gateway never executes it, it only ever
 * renders it into the tail envelope (L1) or serves it as Markdown (L2).
 */
import type { AgentTier } from '@/lib/agent/types';

/** `platform` rows have no owner and are written by administrators only. */
export type SkillScopeKind = 'user' | 'platform';

export type SkillStatus = 'draft' | 'published' | 'archived';

/** `offered` = a member asked for review; `adopted` = an administrator copied it. */
export type SkillShareState = 'none' | 'offered' | 'adopted' | 'rejected';

export type SkillSource = 'manual' | 'upload' | 'url' | 'bundle' | 'seed' | 'adopted';

export const SKILL_STATUSES: readonly SkillStatus[] = ['draft', 'published', 'archived'] as const;
export const SKILL_SHARE_STATES: readonly SkillShareState[] = [
  'none',
  'offered',
  'adopted',
  'rejected',
] as const;
export const SKILL_SOURCES: readonly SkillSource[] = [
  'manual',
  'upload',
  'url',
  'bundle',
  'seed',
  'adopted',
] as const;
export const SKILL_SCOPES: readonly SkillScopeKind[] = ['user', 'platform'] as const;

export interface SkillFile {
  path: string;
  content: string;
  bytes: number;
  sha256: string;
  createdAt: number;
  updatedAt: number;
}

export interface SkillRevision {
  skillId: string;
  revision: number;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  frontmatter: Record<string, unknown>;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  actor: SkillRevisionActor;
  note: string;
  createdAt: number;
}

export type SkillRevisionActor = 'owner' | 'admin' | 'import' | 'agent' | 'restore';

export interface SkillShare {
  id: string;
  skillId: string;
  tokenHint: string;
  createdBy: string;
  expiresAt: number;
  maxUses: number | null;
  uses: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
}

/** The full stored row, decoded: JSON columns parsed, `null` normalised. */
export interface Skill {
  id: string;
  scope: SkillScopeKind;
  ownerUserId: string | null;
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  frontmatter: Record<string, unknown>;
  license: string | null;
  status: SkillStatus;
  enabled: boolean;
  pinned: boolean;
  shareState: SkillShareState;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  source: SkillSource;
  sourceUrl: string | null;
  revision: number;
  fingerprint: string;
  bytes: number;
  servedCount: number;
  fetchedCount: number;
  createdBy: string;
  publishedBy: string | null;
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
  archivedAt: number | null;
}

/** What a write may set; every optional field means "leave it alone" on a patch. */
export interface SkillInput {
  slug?: string;
  name?: string;
  description?: string;
  whenToUse?: string;
  body?: string;
  license?: string | null;
  tags?: readonly string[];
  models?: readonly string[] | null;
  tiers?: readonly AgentTier[] | null;
  enabled?: boolean;
  pinned?: boolean;
  source?: SkillSource;
  sourceUrl?: string | null;
  note?: string;
}

/** The validated, clean payload: what the repository is allowed to write. */
export interface CleanSkill {
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  frontmatter: Record<string, unknown>;
  license: string | null;
  tags: string[];
  models: string[] | null;
  tiers: AgentTier[] | null;
  enabled: boolean;
  pinned: boolean;
  source: SkillSource;
  sourceUrl: string | null;
  bytes: number;
  fingerprint: string;
  note: string;
}

/** The result of parsing an uploaded `SKILL.md`: never stored until the member saves it. */
export interface SkillDraft {
  filename: string;
  slug: string;
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  frontmatter: Record<string, unknown>;
  license: string | null;
  tags: string[];
}

export interface SkillDraftResult {
  draft: SkillDraft;
  warnings: string[];
}

/* ---- selection -------------------------------------------------------------------- */

/**
 * Who is asking. `ownerUserId` is the member's own scope; a system-level key never gets
 * here (§4.3-4).
 */
export interface SkillScope {
  ownerUserId: string;
  modelKey: string;
  tier: AgentTier;
  isAdmin: boolean;
  keyId: string;
}

export type SkillExcludedReason =
  | 'disabled'
  | 'status'
  | 'owner'
  | 'model'
  | 'tier'
  | 'not_relevant'
  | 'budget';

export interface SkillPick {
  id: string;
  slug: string;
  name: string;
  when: string;
  /** Full card text, deterministic (never model written). */
  full: string;
  /** Compact card text: "when" plus up to five short steps. */
  compact: string;
  score: number;
  pinned: boolean;
}

export interface SkillCandidate extends SkillPick {
  version: number;
  units: { full: number; compact: number };
}

export interface ExcludedSkill {
  id: string;
  slug: string;
  name: string;
  reason: SkillExcludedReason;
}

export interface SkillExplanation {
  picks: SkillPick[];
  excluded: ExcludedSkill[];
}

/* ---- import jobs ------------------------------------------------------------------ */

export type SkillImportStatus =
  | 'queued'
  | 'fetching'
  | 'compiling'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type SkillImportErrorCode =
  | 'url_rejected'
  | 'fetch_failed'
  | 'fetch_too_large'
  | 'unsupported_content_type'
  | 'no_fast_model'
  | 'model_failed'
  | 'model_invalid_output'
  | 'secret_detected'
  | 'tag_rejected'
  | 'timeout'
  | 'interrupted';

export interface SkillImportJob {
  id: string;
  userId: string;
  url: string;
  urlHost: string;
  status: SkillImportStatus;
  sourceChars: number;
  fetchedBytes: number;
  contentType: string | null;
  draft: SkillDraft | null;
  modelLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  errorCode: SkillImportErrorCode | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** The skill this job produced or refreshed (R2-16); `null` = not applied yet. */
  appliedSkillId: string | null;
}
