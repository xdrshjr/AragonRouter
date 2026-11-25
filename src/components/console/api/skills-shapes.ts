import {
  readIdentifier,
  readOptionalCount,
  readOptionalText,
  protocolShapeError,
} from './shapes';

/**
 * Defensive readers for `/api/me/skills/**` and `/api/admin/skills/**` payloads.
 *
 * Same rule as every other shape module: an id that is missing makes a row nobody can open,
 * so it is a protocol fault (`ApiError`), while every other field degrades to a harmless
 * default so a server that adds or drops a field never blanks the page.
 *
 * The DTO interfaces mirror `src/lib/agent/skills/dto.ts`. They are mirrored, not imported:
 * the client bundle never pulls the server kernel (see `./index`).
 */

type Rec = Record<string, unknown>;

export type SkillStatusValue = 'draft' | 'published' | 'archived';
export type SkillSourceValue = 'manual' | 'upload' | 'url' | 'bundle' | 'seed' | 'adopted';
export type SkillScopeValue = 'user' | 'platform';
export type SkillShareStateValue = 'none' | 'offered' | 'adopted' | 'rejected';
export type SkillRevisionActor = 'owner' | 'admin' | 'import' | 'agent' | 'restore';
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

export interface SkillReasonView {
  code: string;
  label: string;
}

export interface SkillApplicabilityView {
  applies: boolean;
  reasons: SkillReasonView[];
  models: string[] | null;
  tiers: string[] | null;
}

/** The four verdicts a human may leave (spec E §4.2.1); the same words the gene inbox uses. */
export type SkillFeedbackVerdict = 'helped' | 'misleading' | 'not_applicable' | 'outdated';

export const SKILL_FEEDBACK_VERDICTS: readonly SkillFeedbackVerdict[] = [
  'helped',
  'misleading',
  'not_applicable',
  'outdated',
];

export type SkillReadinessLevel = 'ready' | 'advisory' | 'weak';

export interface SkillReadinessCheckView {
  id: string;
  ok: boolean;
  /** Machine-readable evidence, shown verbatim next to the localized sentence. */
  detail: string;
}

export interface SkillReadinessView {
  level: SkillReadinessLevel;
  checks: SkillReadinessCheckView[];
}

/** The gene a skill was promoted from (`null` for every skill written by hand). */
export interface SkillOriginView {
  geneId: string;
  geneName: string;
  geneRevision: number;
}

/** One row of `GET /skills` (no body). */
export interface SkillRow {
  id: string;
  scope: SkillScopeValue;
  ownerUserId: string | null;
  slug: string;
  name: string;
  description: string;
  when: string;
  status: SkillStatusValue;
  enabled: boolean;
  pinned: boolean;
  shareState: SkillShareStateValue;
  source: SkillSourceValue;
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
  feedback: { helped: number; misleading: number };
  flagged: boolean;
  readiness: SkillReadinessView;
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  archivedAt: number | null;
  applicable: SkillApplicabilityView;
}

/** The administrator's row: the same row plus who owns and published it. */
export interface SkillAdminRow extends SkillRow {
  createdBy: string;
  publishedBy: string | null;
  ownerName: string | null;
}

export interface SkillFileView {
  path: string;
  bytes: number;
  sha256: string;
}

export interface SkillRevisionView {
  revision: number;
  name: string;
  actor: SkillRevisionActor;
  note: string;
  bytes: number;
  createdAt: number;
}

export interface SkillShareView {
  id: string;
  hint: string;
  expiresAt: number;
  maxUses: number | null;
  uses: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
}

export interface SkillDetail extends SkillRow {
  body: string;
  frontmatter: Record<string, unknown>;
  sourceUrl: string | null;
  filesIndex: SkillFileView[];
  revisions: SkillRevisionView[];
  shares: SkillShareView[];
  /** The newest rejection reason and when it was written (`null` = never rejected). */
  reviewNote: string | null;
  reviewedAt: number | null;
  origin: SkillOriginView | null;
}

export interface SkillAdminDetail extends SkillDetail {
  createdBy: string;
  publishedBy: string | null;
  ownerName: string | null;
}

/** One row of the administrator review queue. */
export interface SkillOfferView {
  id: string;
  slug: string;
  name: string;
  description: string;
  when: string;
  ownerUserId: string | null;
  ownerName: string | null;
  shareState: SkillShareStateValue;
  status: SkillStatusValue;
  version: number;
  updatedAt: number;
  bodyPreview: string;
}

/** `agent_config.skill` - the four numbers the settings tab edits. */
export interface SkillConfigView {
  enabled: boolean;
  budgetUnits: number;
  retrieveTopK: number;
  bodyMaxUnits: number;
  /** Whether enough `misleading` verdicts may flag a skill (default off). */
  autoFlag: boolean;
}

export interface SkillCapsView {
  skills: number;
  skillsCap: number;
  platform: number;
  platformCap: number;
  archived: number;
  archivedCap: number;
  platformArchived: number;
  platformArchivedCap: number;
  pinned: number;
  pinnedCap: number;
  orphans: number;
  bytes: number;
}

export interface PoolWarningView {
  sum: number;
  total: number;
}

export interface SkillSettingsView {
  config: SkillConfigView;
  poolWarning: PoolWarningView | null;
  caps: SkillCapsView;
  fastModel: { label: string | null };
}

export interface SkillDryRunPickView {
  id: string;
  slug: string;
  name: string;
  when: string;
  score: number;
  pinned: boolean;
  units: { full: number; compact: number };
}

export interface SkillDryRunView {
  picks: SkillDryRunPickView[];
  excluded: { id: string; slug: string; name: string; reason: string }[];
  units: number;
  wouldInject: boolean;
  topK: number;
  budgetUnits: number;
}

export interface SkillStatsDayView {
  day: string;
  skillId: string;
  slug: string | null;
  hints: number;
  fetched: number;
  /** Picked by the selector, dropped by the budget (`unmet` on the wire). */
  dropped: number;
  escalated: number;
  continued: number;
}

/** One row of the per-skill efficacy table. */
export interface SkillSignalView {
  skillId: string;
  slug: string | null;
  name: string | null;
  status: SkillStatusValue | null;
  hints: number;
  fetched: number;
  dropped: number;
  escalated: number;
  continued: number;
  helped: number;
  misleading: number;
  flagged: boolean;
}

export interface SkillStatsView {
  days: SkillStatsDayView[];
  totals: { hints: number; fetched: number; dropped: number; escalated: number; continued: number };
  top: { skillId: string; slug: string | null; name: string | null; hints: number; fetched: number }[];
  bySkill: SkillSignalView[];
  /** True when `bySkill` was capped, so the page says so instead of implying the end. */
  truncated: boolean;
  /** In-process skip counters, 24 hours, cleared on restart. */
  bySkip: { reason: string; count: number }[];
}

/** The answer of a feedback write: counts only, never the skill (spec E §4.2.4). */
export interface SkillFeedbackOutcome {
  helped: number;
  misleading: number;
  flagged: boolean;
  pinCleared: boolean;
}

/** The parsed `SKILL.md` a member uploaded or the fast model compiled. */
export interface SkillDraftView {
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

export interface SkillImportView {
  id: string;
  url: string;
  urlHost: string;
  status: SkillImportStatus;
  sourceChars: number;
  fetchedBytes: number;
  contentType: string | null;
  draft: SkillDraftView | null;
  modelLabel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  errorCode: SkillImportErrorCode | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** Which skill this job produced or refreshed; `null` = not applied yet. */
  appliedSkillId: string | null;
}

/** `POST /skills/upload` - a parsed draft, never stored by the server. */
export interface SkillUploadView {
  draft: SkillDraftView;
  warnings: string[];
}

/** The parsed pack a `POST /skills/import` answers with. */
export interface SkillPackOutcome {
  created: string[];
  skipped: { slug: string; reason: string }[];
}

/* ---- coercion helpers ------------------------------------------------------------- */

function rec(value: unknown): Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Rec)
    : {};
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function stringsOrNull(value: unknown): string[] | null {
  return Array.isArray(value) ? strings(value) : null;
}

function records(value: unknown): Rec[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Rec => typeof entry === 'object' && entry !== null)
    : [];
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

const STATUSES: readonly SkillStatusValue[] = ['draft', 'published', 'archived'];
const SOURCES: readonly SkillSourceValue[] = [
  'manual',
  'upload',
  'url',
  'bundle',
  'seed',
  'adopted',
];
const SCOPES: readonly SkillScopeValue[] = ['user', 'platform'];
const SHARES: readonly SkillShareStateValue[] = ['none', 'offered', 'adopted', 'rejected'];
const ACTORS: readonly SkillRevisionActor[] = ['owner', 'admin', 'import', 'agent', 'restore'];
const IMPORT_STATUSES: readonly SkillImportStatus[] = [
  'queued',
  'fetching',
  'compiling',
  'succeeded',
  'failed',
  'cancelled',
];

/** True when an unknown string is one of the import error codes (never invents one). */
const IMPORT_ERROR_CODES: readonly string[] = [
  'url_rejected',
  'fetch_failed',
  'fetch_too_large',
  'unsupported_content_type',
  'no_fast_model',
  'model_failed',
  'model_invalid_output',
  'secret_detected',
  'tag_rejected',
  'timeout',
  'interrupted',
];

/* ---- readers ---------------------------------------------------------------------- */

function readUnits(value: unknown): { full: number; compact: number } {
  const raw = rec(value);
  return { full: num(raw.full), compact: num(raw.compact) };
}

function readReadiness(value: unknown): SkillReadinessView {
  const raw = rec(value);
  const level = oneOf<SkillReadinessLevel>(raw.level, ['ready', 'advisory', 'weak'], 'advisory');
  return {
    level,
    checks: records(raw.checks).map((check) => ({
      id: text(check.id, 'unknown'),
      ok: bool(check.ok),
      detail: text(check.detail),
    })),
  };
}

function readOrigin(value: unknown): SkillOriginView | null {
  if (value === null || value === undefined) return null;
  const raw = rec(value);
  const geneId = text(raw.geneId);
  return geneId.length === 0
    ? null
    : { geneId, geneName: text(raw.geneName), geneRevision: num(raw.geneRevision, 1) };
}

function readApplicability(value: unknown): SkillApplicabilityView {
  const raw = rec(value);
  return {
    applies: bool(raw.applies),
    reasons: records(raw.reasons).map((reason) => ({
      code: text(reason.code, 'unknown'),
      label: text(reason.label),
    })),
    models: stringsOrNull(raw.models),
    tiers: stringsOrNull(raw.tiers),
  };
}

/** One skill row; a missing id is a protocol fault. */
export function readSkill(value: unknown): SkillRow {
  const raw = rec(value);
  return {
    id: readIdentifier(raw.id, 'skill'),
    scope: oneOf(raw.scope, SCOPES, 'user'),
    ownerUserId: readOptionalText(raw.ownerUserId),
    slug: text(raw.slug),
    name: text(raw.name),
    description: text(raw.description),
    when: text(raw.when),
    status: oneOf(raw.status, STATUSES, 'draft'),
    enabled: bool(raw.enabled, true),
    pinned: bool(raw.pinned),
    shareState: oneOf(raw.shareState, SHARES, 'none'),
    source: oneOf(raw.source, SOURCES, 'manual'),
    license: readOptionalText(raw.license),
    tags: strings(raw.tags),
    models: stringsOrNull(raw.models),
    tiers: stringsOrNull(raw.tiers),
    version: num(raw.version, 1),
    bytes: num(raw.bytes),
    units: readUnits(raw.units),
    files: num(raw.files),
    servedCount: num(raw.servedCount),
    fetchedCount: num(raw.fetchedCount),
    feedback: {
      helped: num(rec(raw.feedback).helped),
      misleading: num(rec(raw.feedback).misleading),
    },
    flagged: bool(raw.flagged),
    readiness: readReadiness(raw.readiness),
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
    publishedAt: readOptionalCount(raw.publishedAt),
    archivedAt: readOptionalCount(raw.archivedAt),
    applicable: readApplicability(raw.applicable),
  };
}

/** One administrator row: a skill plus ownership. */
export function readAdminSkill(value: unknown): SkillAdminRow {
  const raw = rec(value);
  return {
    ...readSkill(value),
    createdBy: text(raw.createdBy),
    publishedBy: readOptionalText(raw.publishedBy),
    ownerName: readOptionalText(raw.ownerName),
  };
}

/** A list of rows; a non-array is a protocol fault. */
function readRows<T>(value: unknown, reader: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw protocolShapeError('skill list');
  return value.map(reader);
}

export function readSkillList(value: unknown): SkillRow[] {
  return readRows(value, readSkill);
}

export function readAdminSkillList(value: unknown): SkillAdminRow[] {
  return readRows(value, readAdminSkill);
}

export function readFileList(value: unknown): SkillFileView[] {
  return readRows(value, (entry) => {
    const raw = rec(entry);
    return {
      path: readIdentifier(raw.path, 'skill file'),
      bytes: num(raw.bytes),
      sha256: text(raw.sha256),
    };
  });
}

export function readShareList(value: unknown): SkillShareView[] {
  return readRows(value, readShare);
}

export function readShare(value: unknown): SkillShareView {
  const raw = rec(value);
  return {
    id: readIdentifier(raw.id, 'skill share'),
    hint: text(raw.hint),
    expiresAt: num(raw.expiresAt),
    maxUses: readOptionalCount(raw.maxUses),
    uses: num(raw.uses),
    revokedAt: readOptionalCount(raw.revokedAt),
    lastUsedAt: readOptionalCount(raw.lastUsedAt),
    createdAt: num(raw.createdAt),
  };
}

/** `POST /shares` answers `{share, token}`, and the token is shown exactly once. */
export function readMintedShare(value: unknown): { share: SkillShareView; token: string } {
  const raw = rec(value);
  const token = text(raw.token);
  // The plaintext appears in this one response and nowhere else: losing it cannot be repaired.
  if (token.length === 0) throw protocolShapeError('skill share token');
  return { share: readShare(raw.share), token };
}

export function readRevisionList(value: unknown): SkillRevisionView[] {
  return readRows(value, (entry) => {
    const raw = rec(entry);
    return {
      revision: num(raw.revision, 1),
      name: text(raw.name),
      actor: oneOf(raw.actor, ACTORS, 'owner'),
      note: text(raw.note),
      bytes: num(raw.bytes),
      createdAt: num(raw.createdAt),
    };
  });
}

export function readSkillDetail(value: unknown): SkillDetail {
  const raw = rec(value);
  return {
    ...readSkill(value),
    body: text(raw.body),
    frontmatter: rec(raw.frontmatter),
    sourceUrl: readOptionalText(raw.sourceUrl),
    filesIndex: readFileList(raw.filesIndex),
    revisions: readRevisionList(raw.revisions),
    shares: readShareList(raw.shares),
    reviewNote: readOptionalText(raw.reviewNote),
    reviewedAt: readOptionalCount(raw.reviewedAt),
    origin: readOrigin(raw.origin),
  };
}

export function readAdminSkillDetail(value: unknown): SkillAdminDetail {
  const raw = rec(value);
  return {
    ...readSkillDetail(value),
    createdBy: text(raw.createdBy),
    publishedBy: readOptionalText(raw.publishedBy),
    ownerName: readOptionalText(raw.ownerName),
  };
}

export function readOfferList(value: unknown): SkillOfferView[] {
  return readRows(value, (entry) => {
    const raw = rec(entry);
    return {
      id: readIdentifier(raw.id, 'skill offer'),
      slug: text(raw.slug),
      name: text(raw.name),
      description: text(raw.description),
      when: text(raw.when),
      ownerUserId: readOptionalText(raw.ownerUserId),
      ownerName: readOptionalText(raw.ownerName),
      shareState: oneOf(raw.shareState, SHARES, 'offered'),
      status: oneOf(raw.status, STATUSES, 'draft'),
      version: num(raw.version, 1),
      updatedAt: num(raw.updatedAt),
      bodyPreview: text(raw.bodyPreview),
    };
  });
}

export function readSettings(value: unknown): SkillSettingsView {
  const raw = rec(value);
  const config = rec(raw.config);
  const caps = rec(raw.caps);
  const warning = raw.poolWarning === null || raw.poolWarning === undefined ? null : rec(raw.poolWarning);
  return {
    config: {
      enabled: bool(config.enabled),
      budgetUnits: num(config.budgetUnits),
      retrieveTopK: num(config.retrieveTopK),
      bodyMaxUnits: num(config.bodyMaxUnits),
      autoFlag: bool(config.autoFlag),
    },
    poolWarning:
      warning === null ? null : { sum: num(warning.sum), total: num(warning.total) },
    caps: {
      skills: num(caps.skills),
      skillsCap: num(caps.skillsCap),
      platform: num(caps.platform),
      platformCap: num(caps.platformCap),
      archived: num(caps.archived),
      archivedCap: num(caps.archivedCap),
      platformArchived: num(caps.platformArchived),
      platformArchivedCap: num(caps.platformArchivedCap),
      pinned: num(caps.pinned),
      pinnedCap: num(caps.pinnedCap),
      orphans: num(caps.orphans),
      bytes: num(caps.bytes),
    },
    fastModel: { label: readOptionalText(rec(raw.fastModel).label) },
  };
}

export function readDryRun(value: unknown): SkillDryRunView {
  const raw = rec(value);
  return {
    picks: readRows(raw.picks, (entry) => {
      const pick = rec(entry);
      return {
        id: readIdentifier(pick.id, 'skill pick'),
        slug: text(pick.slug),
        name: text(pick.name),
        when: text(pick.when),
        score: num(pick.score),
        pinned: bool(pick.pinned),
        units: readUnits(pick.units),
      };
    }),
    excluded: records(raw.excluded).map((entry) => ({
      id: text(entry.id),
      slug: text(entry.slug),
      name: text(entry.name),
      reason: text(entry.reason, 'unknown'),
    })),
    units: num(raw.units),
    wouldInject: bool(raw.wouldInject),
    topK: num(raw.topK),
    budgetUnits: num(raw.budgetUnits),
  };
}

export function readStats(value: unknown): SkillStatsView {
  const raw = rec(value);
  const totals = rec(raw.totals);
  return {
    days: records(raw.days).map((entry) => ({
      day: text(entry.day),
      skillId: text(entry.skillId),
      slug: readOptionalText(entry.slug),
      hints: num(entry.hints),
      fetched: num(entry.fetched),
      dropped: num(entry.dropped),
      escalated: num(entry.escalated),
      continued: num(entry.continued),
    })),
    totals: {
      hints: num(totals.hints),
      fetched: num(totals.fetched),
      dropped: num(totals.dropped),
      escalated: num(totals.escalated),
      continued: num(totals.continued),
    },
    bySkill: records(raw.bySkill).map((entry) => ({
      skillId: text(entry.skillId),
      slug: readOptionalText(entry.slug),
      name: readOptionalText(entry.name),
      status: typeof entry.status === 'string' ? oneOf(entry.status, STATUSES, 'draft') : null,
      hints: num(entry.hints),
      fetched: num(entry.fetched),
      dropped: num(entry.dropped),
      escalated: num(entry.escalated),
      continued: num(entry.continued),
      helped: num(entry.helped),
      misleading: num(entry.misleading),
      flagged: bool(entry.flagged),
    })),
    truncated: bool(raw.truncated),
    bySkip: records(raw.bySkip).map((entry) => ({
      reason: text(entry.reason, 'unknown'),
      count: num(entry.count),
    })),
    top: records(raw.top).map((entry) => ({
      skillId: text(entry.skillId),
      slug: readOptionalText(entry.slug),
      name: readOptionalText(entry.name),
      hints: num(entry.hints),
      fetched: num(entry.fetched),
    })),
  };
}

function readDraft(value: unknown): SkillDraftView {
  const raw = rec(value);
  return {
    filename: text(raw.filename),
    slug: text(raw.slug),
    name: text(raw.name),
    description: text(raw.description),
    whenToUse: text(raw.whenToUse),
    body: text(raw.body),
    frontmatter: rec(raw.frontmatter),
    license: readOptionalText(raw.license),
    tags: strings(raw.tags),
  };
}

export function readImportJob(value: unknown): SkillImportView {
  const raw = rec(value);
  const code = typeof raw.errorCode === 'string' && IMPORT_ERROR_CODES.includes(raw.errorCode)
    ? (raw.errorCode as SkillImportErrorCode)
    : null;
  return {
    id: readIdentifier(raw.id, 'skill import'),
    url: text(raw.url),
    urlHost: text(raw.urlHost),
    status: oneOf(raw.status, IMPORT_STATUSES, 'queued'),
    sourceChars: num(raw.sourceChars),
    fetchedBytes: num(raw.fetchedBytes),
    contentType: readOptionalText(raw.contentType),
    draft: raw.draft === null || raw.draft === undefined ? null : readDraft(raw.draft),
    modelLabel: readOptionalText(raw.modelLabel),
    inputTokens: readOptionalCount(raw.inputTokens),
    outputTokens: readOptionalCount(raw.outputTokens),
    errorCode: code,
    errorMessage: readOptionalText(raw.errorMessage),
    createdAt: num(raw.createdAt),
    updatedAt: num(raw.updatedAt),
    finishedAt: readOptionalCount(raw.finishedAt),
    appliedSkillId: readOptionalText(raw.appliedSkillId),
  };
}

export function readImportList(value: unknown): SkillImportView[] {
  return readRows(value, readImportJob);
}

export function readUploadResult(value: unknown): SkillUploadView {
  const raw = rec(value);
  const draft = readDraft(raw.draft);
  // Without a name there is nothing to review, so this is a fault and not a degraded field.
  if (draft.name.length === 0) throw protocolShapeError('skill draft');
  return { draft, warnings: strings(raw.warnings) };
}

/** `POST …/feedback` answers `{helped, misleading, flagged, pinCleared}`. */
export function readFeedbackOutcome(value: unknown): SkillFeedbackOutcome {
  const raw = rec(value);
  return {
    helped: num(raw.helped),
    misleading: num(raw.misleading),
    flagged: bool(raw.flagged),
    pinCleared: bool(raw.pinCleared),
  };
}

export function readPackOutcome(value: unknown): SkillPackOutcome {
  const raw = rec(value);
  return {
    created: strings(raw.created),
    skipped: records(raw.skipped).map((entry) => ({
      slug: text(entry.slug),
      reason: text(entry.reason, 'invalid'),
    })),
  };
}

/** `POST /offers/{id}` answers `{skillId?, offer}`. */
export function readOfferOutcome(value: unknown): { skillId: string | null; offer: SkillOfferView } {
  const raw = rec(value);
  const [offer] = readOfferList([raw.offer]);
  if (!offer) throw protocolShapeError('skill offer');
  return { skillId: readOptionalText(raw.skillId), offer };
}
