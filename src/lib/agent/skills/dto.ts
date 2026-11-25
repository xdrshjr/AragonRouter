/**
 * Wire shapes of the skill library (spec SK §7.2 - §7.4).
 *
 * Three audiences, three DTOs: a member sees their own rows, an administrator sees the same
 * rows plus ownership, and a client sees the compact discovery index. None of them ever
 * carries a share token, a share hash or another member's identity beyond a display name.
 */
import type { AgentConfig } from '@/lib/agent/config';
import type { AgentTier, SkipReason } from '@/lib/agent/types';
import { unitsOf } from '@/lib/agent/text';
import { renderSkillCards } from '@/lib/agent/skills/render';
import { skillReadinessOf } from '@/lib/agent/skills/readiness';
import type { ReadinessCheckId, ReadinessLevel } from '@/shared/skills/readiness';
import type {
  Skill,
  SkillFile,
  SkillImportJob,
  SkillRevision,
  SkillShare,
  SkillStatus,
} from '@/lib/agent/skills/types';

/** The sub-pools against the envelope budget (spec SK 5.6). */
export interface PoolWarning {
  sum: number;
  total: number;
}

export interface SkillReasonDto {
  code: string;
  label: string;
}

/** "Would this skill ride along right now" - only the reasons that do not depend on a request. */
export interface SkillApplicabilityDto {
  applies: boolean;
  reasons: SkillReasonDto[];
  models: string[] | null;
  tiers: string[] | null;
}

export interface SkillListItemDto {
  id: string;
  scope: 'user' | 'platform';
  ownerUserId: string | null;
  slug: string;
  name: string;
  description: string;
  when: string;
  status: SkillStatus;
  enabled: boolean;
  pinned: boolean;
  shareState: Skill['shareState'];
  source: Skill['source'];
  license: string | null;
  tags: string[];
  models: string[] | null;
  tiers: string[] | null;
  version: number;
  bytes: number;
  units: { full: number; compact: number };
  files: number;
  servedCount: number;
  fetchedCount: number;
  /** The human verdicts (spec E §4.2.5): the only signal an automatic decision may use. */
  feedback: { helped: number; misleading: number };
  /**
   * `platform_skills.needs_review`. Called `flagged` on the wire because `reviewNote` /
   * `reviewedAt` already mean "this submission was rejected" (spec E R-11).
   */
  flagged: boolean;
  /** Whether this card is worth delivering in its current shape (spec E §4.3.2). */
  readiness: SkillReadinessDto;
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  archivedAt: number | null;
  applicable: SkillApplicabilityDto;
}

/** One readiness check on the wire: the id is the dictionary key, the detail is its evidence. */
export interface SkillReadinessCheckDto {
  id: ReadinessCheckId;
  ok: boolean;
  /** Machine-readable detail (`1432 / 1400`, `heading, 3`), shown verbatim in the tooltip. */
  detail: string;
}

export interface SkillReadinessDto {
  level: ReadinessLevel;
  checks: SkillReadinessCheckDto[];
}

export interface SkillAdminListItemDto extends SkillListItemDto {
  createdBy: string;
  publishedBy: string | null;
  ownerName: string | null;
}

export interface SkillFileDto {
  path: string;
  bytes: number;
  sha256: string;
}

export interface SkillRevisionDto {
  revision: number;
  name: string;
  actor: SkillRevision['actor'];
  note: string;
  bytes: number;
  createdAt: number;
}

export interface SkillShareDto {
  id: string;
  hint: string;
  expiresAt: number;
  maxUses: number | null;
  uses: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface SkillDetailDto extends SkillListItemDto {
  body: string;
  frontmatter: Record<string, unknown>;
  sourceUrl: string | null;
  filesIndex: SkillFileDto[];
  revisions: SkillRevisionDto[];
  shares: SkillShareDto[];
  /** The newest rejection reason, so "the member was told why" is finally true (R2-15). */
  reviewNote: string | null;
  reviewedAt: number | null;
  /**
   * The gene this skill was promoted from, resolved once per detail read (spec E §4.5.3).
   * Deliberately not on the list DTO: one extra query per row would turn a 100-row page into
   * 101 queries.
   */
  origin: SkillOriginDto | null;
}

/** "This skill started life as one of my genes"; `geneRevision` is the gene version then. */
export interface SkillOriginDto {
  geneId: string;
  geneName: string;
  geneRevision: number;
}

export interface SkillAdminDetailDto extends SkillDetailDto {
  createdBy: string;
  publishedBy: string | null;
  ownerName: string | null;
}

export interface SkillOfferDto {
  id: string;
  slug: string;
  name: string;
  description: string;
  when: string;
  ownerUserId: string | null;
  ownerName: string | null;
  shareState: Skill['shareState'];
  status: SkillStatus;
  version: number;
  updatedAt: number;
  bodyPreview: string;
}

export interface SkillCapsDto {
  skills: number;
  skillsCap: number;
  platform: number;
  platformCap: number;
  /** The caller's own archive, which has its own ceiling (R2 §4.3). */
  archived: number;
  archivedCap: number;
  platformArchived: number;
  platformArchivedCap: number;
  pinned: number;
  pinnedCap: number;
  /** Rows whose owning skill is gone; always zero while foreign keys are on (R2-14). */
  orphans: number;
  bytes: number;
}

export interface SkillFastModelDto {
  label: string | null;
}

export interface SkillSettingsDto {
  config: AgentConfig['skill'];
  poolWarning: PoolWarning | null;
  caps: SkillCapsDto;
  fastModel: SkillFastModelDto;
}

export interface SkillDryRunPickDto {
  id: string;
  slug: string;
  name: string;
  when: string;
  score: number;
  pinned: boolean;
  units: { full: number; compact: number };
}

export interface SkillDryRunDto {
  picks: SkillDryRunPickDto[];
  excluded: { id: string; slug: string; name: string; reason: string }[];
  units: number;
  wouldInject: boolean;
  topK: number;
  budgetUnits: number;
}

export interface SkillStatsDayDto {
  day: string;
  skillId: string;
  slug: string | null;
  hints: number;
  fetched: number;
  /** Cards the selector picked but the budget could not fit (`unmet` in the column). */
  dropped: number;
  /** Full text pulled after delivery (spec E §4.1.5): an upper bound, never a causal claim. */
  escalated: number;
  /** Another successful call after delivery, without a pull: the self-sufficiency numerator. */
  continued: number;
}

/** One row of the per-skill efficacy table: the window's totals plus the human verdicts. */
export interface SkillStatsSkillDto {
  skillId: string;
  slug: string | null;
  name: string | null;
  status: SkillStatus | null;
  hints: number;
  fetched: number;
  dropped: number;
  escalated: number;
  continued: number;
  helped: number;
  misleading: number;
  flagged: boolean;
}

export interface SkillStatsDto {
  days: SkillStatsDayDto[];
  totals: { hints: number; fetched: number; dropped: number; escalated: number; continued: number };
  top: { skillId: string; slug: string | null; name: string | null; hints: number; fetched: number }[];
  /** Every skill of the window, most hinted first; at most `SKILL_LIMITS.efficacySkillRowsMax`. */
  bySkill: SkillStatsSkillDto[];
  /** True when {@link bySkill} was capped, so the page can say so instead of implying the end. */
  truncated: boolean;
  /** In-process, 24-hour, cleared on restart: the four `skill_*` reasons only (L-R2-4). */
  bySkip: { reason: SkipReason; count: number }[];
}

export interface SkillImportDto {
  id: string;
  url: string;
  urlHost: string;
  status: SkillImportJob['status'];
  sourceChars: number;
  fetchedBytes: number;
  contentType: string | null;
  draft: SkillImportJob['draft'];
  modelLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** Exposed so the dialog can offer "refresh this skill" instead of a 409 (R2 C-05). */
  appliedSkillId: string | null;
}

export interface SkillClientItemDto {
  slug: string;
  name: string;
  description: string;
  when: string;
  tags: string[];
  version: number;
  scope: 'user' | 'platform';
  units: number;
}

/** The reasons a member sees in "why is this not used", in the order the gates run. */
export function applicabilityOf(
  skill: Skill,
  context: { isAdmin: boolean; tier: AgentTier; masterEnabled: boolean },
): SkillApplicabilityDto {
  const reasons: SkillReasonDto[] = [];
  if (!context.masterEnabled) reasons.push({ code: 'master_off', label: 'the skill layer is switched off' });
  if (skill.status !== 'published') reasons.push({ code: 'status', label: `status is ${skill.status}` });
  if (!skill.enabled) reasons.push({ code: 'disabled', label: 'this skill is switched off' });
  if (skill.models !== null && skill.models.length > 0) {
    reasons.push({ code: 'model_scope', label: `only for ${skill.models.length} model(s)` });
  }
  if (!context.isAdmin && skill.tiers !== null && !skill.tiers.includes(context.tier)) {
    reasons.push({ code: 'tier', label: `not for the ${context.tier} plan` });
  }
  return {
    applies: reasons.every((reason) => reason.code === 'model_scope'),
    reasons,
    models: skill.models,
    tiers: skill.tiers,
  };
}

export function toSkillListItem(skill: Skill, context: SkillListItemContext): SkillListItemDto {
  const cards = renderSkillCards({
    slug: skill.slug,
    name: skill.name,
    version: skill.revision,
    whenToUse: skill.whenToUse,
    description: skill.description,
    body: skill.body,
    more: null,
  });
  return {
    id: skill.id,
    scope: skill.scope,
    ownerUserId: skill.ownerUserId,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    when: skill.whenToUse,
    status: skill.status,
    enabled: skill.enabled,
    pinned: skill.pinned,
    shareState: skill.shareState,
    source: skill.source,
    license: skill.license,
    tags: skill.tags,
    models: skill.models,
    tiers: skill.tiers,
    version: skill.revision,
    bytes: skill.bytes,
    units: { full: unitsOf(cards.full), compact: unitsOf(cards.compact) },
    files: context.files ?? 0,
    servedCount: skill.servedCount,
    fetchedCount: skill.fetchedCount,
    feedback: { helped: skill.helpedCount, misleading: skill.misleadingCount },
    flagged: skill.needsReview,
    readiness: readinessOfRow(skill, context, { full: unitsOf(cards.full), compact: unitsOf(cards.compact) }),
      createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
    publishedAt: skill.publishedAt,
    archivedAt: skill.archivedAt,
    applicable: applicabilityOf(skill, context),
  };
}

export function toSkillAdminListItem(
  skill: Skill,
  context: SkillListItemContext & { ownerName: string | null },
): SkillAdminListItemDto {
  return {
    ...toSkillListItem(skill, context),
    createdBy: skill.createdBy,
    publishedBy: skill.publishedBy,
    ownerName: context.ownerName,
  };
}

export function toSkillFileDto(file: Pick<SkillFile, 'path' | 'bytes' | 'sha256'>): SkillFileDto {
  return { path: file.path, bytes: file.bytes, sha256: file.sha256 };
}

export function toSkillRevisionDto(revision: SkillRevision): SkillRevisionDto {
  return {
    revision: revision.revision,
    name: revision.name,
    actor: revision.actor,
    note: revision.note,
    bytes: Buffer.byteLength(revision.body, 'utf8'),
    createdAt: revision.createdAt,
  };
}

export function toSkillShareDto(share: SkillShare): SkillShareDto {
  return {
    id: share.id,
    hint: share.tokenHint,
    expiresAt: share.expiresAt,
    maxUses: share.maxUses,
    uses: share.uses,
    revokedAt: share.revokedAt,
    lastUsedAt: share.lastUsedAt,
    createdAt: share.createdAt,
  };
}

export function toSkillDetail(
  skill: Skill,
  context: SkillListItemContext,
  extra: {
    files: SkillFile[];
    revisions: SkillRevision[];
    shares: SkillShare[];
    reviewNote: string | null;
    reviewedAt: number | null;
    origin: SkillOriginDto | null;
  },
): SkillDetailDto {
  return {
    ...toSkillListItem(skill, { ...context, files: extra.files.length }),
    body: skill.body,
    frontmatter: skill.frontmatter,
    sourceUrl: skill.sourceUrl,
    filesIndex: extra.files.map(toSkillFileDto),
    revisions: extra.revisions.map(toSkillRevisionDto),
    shares: extra.shares.map(toSkillShareDto),
    reviewNote: extra.reviewNote,
    reviewedAt: extra.reviewedAt,
    origin: extra.origin,
  };
}

export function toSkillAdminDetail(
  skill: Skill,
  context: SkillListItemContext,
  extra: {
    files: SkillFile[];
    revisions: SkillRevision[];
    shares: SkillShare[];
    ownerName: string | null;
    reviewNote: string | null;
    reviewedAt: number | null;
    origin: SkillOriginDto | null;
  },
): SkillAdminDetailDto {
  return {
    ...toSkillDetail(skill, context, extra),
    createdBy: skill.createdBy,
    publishedBy: skill.publishedBy,
    ownerName: extra.ownerName,
  };
}

export function toSkillClientItem(skill: Skill): SkillClientItemDto {
  const cards = renderSkillCards({
    slug: skill.slug,
    name: skill.name,
    version: skill.revision,
    whenToUse: skill.whenToUse,
    description: skill.description,
    body: skill.body,
    more: null,
  });
  return {
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    when: skill.whenToUse,
    tags: skill.tags,
    version: skill.revision,
    scope: skill.scope,
    units: unitsOf(cards.full),
  };
}

export function toSkillImportDto(job: SkillImportJob): SkillImportDto {
  return {
    id: job.id,
    url: job.url,
    urlHost: job.urlHost,
    status: job.status,
    sourceChars: job.sourceChars,
    fetchedBytes: job.fetchedBytes,
    contentType: job.contentType,
    draft: job.draft,
    modelLabel: job.modelLabel,
    inputTokens: job.inputTokens,
    outputTokens: job.outputTokens,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    appliedSkillId: job.appliedSkillId,
  };
}

/**
 * What a list row needs beyond the row itself.
 *
 * `bodyMaxUnits` / `compactCardUnits` are here because the readiness checklist judges both card
 * forms against them, and `service.ts` already loads the configuration once per request
 * (spec E R-06) - so passing them costs no extra read.
 */
export interface SkillListItemContext {
  isAdmin: boolean;
  tier: AgentTier;
  masterEnabled: boolean;
  /** Attachment count; a detail DTO fills it from the rows it already loaded. */
  files?: number;
  bodyMaxUnits: number;
  compactCardUnits: number;
}

/** The readiness fragment of a row, over the card units the row has already rendered. */
function readinessOfRow(
  skill: Skill,
  context: SkillListItemContext,
  units: { full: number; compact: number },
): SkillReadinessDto {
  const report = skillReadinessOf(skill, context, units);
  return {
    level: report.level,
    checks: report.checks.map((check) => ({ id: check.id, ok: check.ok, detail: check.detail })),
  };
}

/**
 * Sub-pools that exceed the envelope budget: the settings page shows one line and one
 * suggested correction, and never saves it by itself (spec SK 5.6).
 */
export function skillPoolWarningOf(config: AgentConfig): PoolWarning | null {
  const sum =
    config.memory.contextBudgetUnits +
    config.gene.contextBudgetUnits +
    config.guidance.budgetUnits +
    config.capability.budgetUnits +
    config.skill.budgetUnits;
  const total = config.inject.totalBudgetUnits;
  return sum > total ? { sum, total } : null;
}
