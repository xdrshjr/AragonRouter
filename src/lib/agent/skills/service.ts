/**
 * The route layer's single entry point (spec SK §8.1): each function validates, writes,
 * invalidates the cache, records an event and returns a DTO. Routes stay thin, so "who may
 * write what" lives in one place instead of twenty-eight.
 */
import { getAgentLayerMode } from '@/lib/env';
import { getUserById } from '@/lib/users';
import { queryAll, queryOne, withTransaction } from '@/lib/db';
import {
  loadAgentConfig,
  mergeAgentConfig,
  saveAgentConfig,
  invalidateAgentConfigCache,
  type AgentConfig,
} from '@/lib/agent/config';
import { SKILL_SKIP_REASONS, type AgentTier, type NeutralConversation } from '@/lib/agent/types';
import { skipCounters } from '@/lib/agent/counters';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import {
  skillConflictError,
  skillNotFoundError,
  skillValidationError,
} from '@/lib/agent/skills/errors';
import { validateSkillInput, isContentPatch } from '@/lib/agent/skills/validate';
import {
  assertArchivedBudget,
  assertCapacity,
  clearNeedsReview,
  countArchivedSkills,
  countLiveSkills,
  countOrphanRows,
  countPinned,
  deleteSkillRow,
  latestReviewEvent,
  getSkill,
  getSkillAnyScope,
  insertSkill,
  insertSkillEvent,
  listSkills,
  setShareState,
  setSkillFlags,
  setSkillState,
  updateSkillRow,
  type ListSkillOptions,
} from '@/lib/agent/skills/repository';
import { invalidateForSkill, type SkillDoc } from '@/lib/agent/skills/cache';
import { readinessEvidence, skillReadiness } from '@/lib/agent/skills/readiness';
import { clearSkillReviewFlag, noteContentReviewClear } from '@/lib/agent/skills/feedback';
import { getGene, setGenePromotedSkill } from '@/lib/agent/gene/repository';
import { listRevisions, restoreRevision, setRevisionNumber, writeRevision } from '@/lib/agent/skills/revisions';
import { listFiles, listFileIndex, upsertFile, deleteFile } from '@/lib/agent/skills/files';
import type { IncomingSkillFile } from '@/lib/agent/skills/validate';
import { listShares, createShare, revokeShare, type CreateShareInput } from '@/lib/agent/skills/shares';
import { explainSkills, loadDocsForDryRun, scopeOfAgentPlan } from '@/lib/agent/skills/select';
import { unitsOf } from '@/lib/agent/text';
import {
  skillPoolWarningOf,
  toSkillAdminDetail,
  toSkillAdminListItem,
  toSkillDetail,
  toSkillFileDto,
  toSkillListItem,
  type SkillAdminDetailDto,
  type SkillAdminListItemDto,
  type SkillCapsDto,
  type SkillDetailDto,
  type SkillDryRunDto,
  type SkillFileDto,
  type SkillListItemDto,
  type SkillOfferDto,
  type SkillOriginDto,
  type SkillSettingsDto,
  type SkillShareDto,
  type SkillStatsDto,
  type SkillStatsSkillDto,
} from '@/lib/agent/skills/dto';
import type {
  Skill,
  SkillDraft,
  SkillInput,
  SkillRevisionActor,
  SkillStatus,
} from '@/lib/agent/skills/types';

export interface SkillActor {
  userId: string;
  isAdmin: boolean;
}

/* ---- shared context ----------------------------------------------------------------- */

function isMasterEnabled(config: AgentConfig): boolean {
  return getAgentLayerMode() !== 'off' && config.enabled && config.skill.enabled;
}

function displayNameOf(ownerUserId: string | null): string | null {
  if (ownerUserId === null) return null;
  return getUserById(ownerUserId)?.displayName ?? ownerUserId;
}

/**
 * Everything a DTO needs, read once per request.
 *
 * `bodyMaxUnits` / `compactCardUnits` travel with it because the readiness checklist of every
 * list row judges both card forms against them, and the configuration is already loaded here
 * (spec E R-06) - so passing them costs no extra read.
 */
interface DtoContext {
  isAdmin: boolean;
  tier: AgentTier;
  masterEnabled: boolean;
  bodyMaxUnits: number;
  compactCardUnits: number;
}

function dtoContext(actor: SkillActor): DtoContext {
  const user = getUserById(actor.userId);
  const config = loadAgentConfig();
  return {
    isAdmin: actor.isAdmin,
    tier: user?.tier ?? 'basic',
    masterEnabled: isMasterEnabled(config),
    bodyMaxUnits: config.skill.bodyMaxUnits,
    compactCardUnits: SKILL_LIMITS.compactCardUnits,
  };
}

/** The gene this skill was promoted from, resolved once per detail read (spec E §4.5.3). */
function originOf(skillId: string): SkillOriginDto | null {
  const row = queryOne<{ id: string; name: string; revision: number }>(
    'SELECT id, name, revision FROM agent_genes WHERE promoted_skill_id = ? ORDER BY updated_at DESC LIMIT 1',
    [skillId],
  );
  return row ? { geneId: row.id, geneName: row.name, geneRevision: Number(row.revision) } : null;
}

function listItemOf(skill: Skill, context: DtoContext): SkillListItemDto {
  return toSkillListItem(skill, { ...context, files: listFileIndex(skill.id).length });
}

function adminListItemOf(skill: Skill, context: DtoContext): SkillAdminListItemDto {
  return toSkillAdminListItem(skill, {
    ...context,
    files: listFileIndex(skill.id).length,
    ownerName: displayNameOf(skill.ownerUserId),
  });
}

/**
 * The newest rejection reason, read once per detail.
 *
 * Both detail constructors must feed it: `SkillAdminDetailDto extends SkillDetailDto` and
 * `toSkillAdminDetail` spreads `toSkillDetail`, so a missing value here is a type error or an
 * `undefined` in the JSON (spec R2 C-06).
 */
function reviewOf(skillId: string): { reviewNote: string | null; reviewedAt: number | null } {
  const review = latestReviewEvent(skillId);
  return { reviewNote: review?.detail ?? null, reviewedAt: review?.at ?? null };
}

function detailOf(skill: Skill, context: DtoContext): SkillDetailDto {
  return toSkillDetail(skill, context, {
    files: listFiles(skill.id),
    revisions: listRevisions(skill.id),
    shares: listShares(skill.ownerUserId, skill.id),
    ...reviewOf(skill.id),
    origin: originOf(skill.id),
  });
}

function adminDetailOf(skill: Skill, context: DtoContext): SkillAdminDetailDto {
  return toSkillAdminDetail(skill, context, {
    files: listFiles(skill.id),
    revisions: listRevisions(skill.id),
    shares: listShares(skill.ownerUserId, skill.id),
    ownerName: displayNameOf(skill.ownerUserId),
    ...reviewOf(skill.id),
    origin: originOf(skill.id),
  });
}

function record(actor: SkillActor, skill: Skill | null, kind: string, detail = ''): void {
  insertSkillEvent({
    skillId: skill?.id ?? null,
    slug: skill?.slug ?? null,
    scope: skill?.scope ?? null,
    kind,
    status: skill?.status ?? null,
    actorUserId: actor.userId,
    actorRole: actor.isAdmin ? 'admin' : 'member',
    detail: detail.slice(0, 500),
  });
}

/**
 * The revision counter moves only when the visible text changed (AC-SK-17).
 *
 * Publishing is deliberately *not* a version (spec R2 §4.2): the evidence for a publish lives
 * in `skill_events` (`state:published`), where it cannot push the ten kept content versions out
 * of the history. `revisionActor` exists only for the import refresh, whose version is stamped
 * `import` instead of `owner`.
 */
function snapshotContent(
  actor: SkillActor,
  before: Skill,
  after: Skill,
  note: string,
  revisionActor?: SkillRevisionActor,
): Skill {
  if (after.fingerprint === before.fingerprint) return after;
  const next = { ...after, revision: before.revision + 1 };
  setRevisionNumber(after.id, next.revision);
  const who = revisionActor ?? (actor.isAdmin && after.scope === 'platform' ? 'admin' : 'owner');
  writeRevision(next, who, note);
  return next;
}

/** Load a row by id regardless of scope; used by the administrator surface only. */
function anyScope(id: string): Skill {
  const skill = getSkillAnyScope(id);
  if (!skill) throw skillNotFoundError();
  return skill;
}

/**
 * Both directions of the archive, which are deliberately asymmetric (spec R2 §4.3-3):
 * entering must fit the archive budget, leaving must fit the live quota. Without the second
 * half a member could push the live library to 101 rows by restoring archived ones.
 */
function assertStateBudget(ownerUserId: string | null, from: SkillStatus, to: SkillStatus): void {
  if (to === 'archived') assertArchivedBudget(ownerUserId);
  if (from === 'archived') assertCapacity(ownerUserId);
}

function assertStateTransition(current: Skill, status: SkillStatus): void {
  if (current.status === status) throw skillConflictError(`the skill is already ${status}`);
  if (status === 'published' && current.body.trim().length === 0) {
    throw skillValidationError('body', 'a skill needs a body before it can be published');
  }
}

/* ---- member library ---------------------------------------------------------------- */

export function listMemberSkills(
  actor: SkillActor,
  options: ListSkillOptions,
): { rows: SkillListItemDto[]; nextCursor: string | null; cap: number } {
  const context = dtoContext(actor);
  const result = listSkills(actor.userId, options);
  return {
    rows: result.rows.map((skill) => listItemOf(skill, context)),
    nextCursor: result.nextCursor,
    cap: SKILL_LIMITS.perUserCap,
  };
}

export function getMemberSkill(actor: SkillActor, id: string): SkillDetailDto {
  const skill = getSkill(actor.userId, id);
  if (!skill) throw skillNotFoundError();
  return detailOf(skill, dtoContext(actor));
}

export function createMemberSkill(actor: SkillActor, input: SkillInput): SkillDetailDto {
  const clean = validateSkillInput({ ...input, source: inputSource(input) });
  const created = insertSkill(actor.userId, actor.userId, clean);
  writeRevision(created, 'owner', 'initial version');
  invalidateForSkill(created);
  record(actor, created, 'create', `source=${created.source}`);
  return detailOf(created, dtoContext(actor));
}

function inputSource(input: SkillInput): Skill['source'] {
  return input.source ?? 'manual';
}

export function updateMemberSkill(actor: SkillActor, id: string, patch: SkillInput): SkillDetailDto {
  const current = getSkill(actor.userId, id);
  if (!current) throw skillNotFoundError();
  if (current.status === 'archived') {
    throw skillConflictError('restore the skill from the archive before editing it');
  }
  const clean = validateSkillInput(patch, current);
  if (clean.pinned && !current.pinned && countPinned(actor.userId) >= SKILL_LIMITS.pinnedMax) {
    throw skillConflictError(`at most ${SKILL_LIMITS.pinnedMax} skills may be pinned`);
  }
  const next = withTransaction(() => {
    const updated = updateSkillRow(actor.userId, id, clean);
    const saved = isContentPatch(patch)
      ? snapshotContent(actor, current, updated, patch.note ?? '')
      : updated;
    // The complaint was about the old text, so writing new text dismisses the flag in the same
    // transaction as the version it produced (spec E R-03, exit 1).
    if (isContentPatch(patch)) clearContentReviewFlag(saved, actor);
    return getSkillAnyScope(id) ?? saved;
  });
  invalidateForSkill(next);
  record(actor, next, 'update');
  return detailOf(next, dtoContext(actor));
}

/**
 * The automatic exit of the review flag: one save of new content, one cleared flag.
 *
 * It writes an event only when the flag really moved, so the audit trail never shows a
 * dismissal that did not happen.
 */
function clearContentReviewFlag(skill: Skill, actor: SkillActor): void {
  if (clearNeedsReview(skill.id)) noteContentReviewClear(skill, actor, 'content updated');
}

export function toggleMemberSkill(actor: SkillActor, id: string, enabled: boolean): SkillDetailDto {
  const current = getSkill(actor.userId, id);
  if (!current) throw skillNotFoundError();
  const updated = setSkillFlags(actor.userId, id, { enabled });
  invalidateForSkill(updated);
  record(actor, updated, enabled ? 'enable' : 'disable');
  return detailOf(updated, dtoContext(actor));
}

export function pinMemberSkill(actor: SkillActor, id: string, pinned: boolean): SkillDetailDto {
  const current = getSkill(actor.userId, id);
  if (!current) throw skillNotFoundError();
  assertPinnable(current, pinned);
  // `!current.pinned` makes the switch idempotent (R2-07): pinning an already pinned skill is
  // a no-op, not a 409 reading "at most 3 may be pinned" about a row that is one of the three.
  if (pinned && !current.pinned && countPinned(actor.userId) >= SKILL_LIMITS.pinnedMax) {
    throw skillConflictError(`at most ${SKILL_LIMITS.pinnedMax} skills may be pinned`);
  }
  const updated = setSkillFlags(actor.userId, id, { pinned });
  invalidateForSkill(updated);
  record(actor, updated, pinned ? 'pin' : 'unpin');
  return detailOf(updated, dtoContext(actor));
}

/**
 * A flagged skill cannot occupy a pin slot (spec E §4.2.3).
 *
 * That is the flag's only mechanical consequence, and it is why the flag needs an exit: without
 * one, `outdated` (which is not behind `autoFlag`) would lock the pin switch forever.
 */
function assertPinnable(skill: Skill, pinned: boolean): void {
  if (pinned && !skill.pinned && skill.needsReview) {
    throw skillConflictError('clear the review flag before pinning this skill');
  }
}

export function deleteMemberSkill(actor: SkillActor, id: string): void {
  const removed = deleteSkillRow(actor.userId, id);
  invalidateForSkill(removed);
  record(actor, removed, 'delete');
}

export function setMemberSkillState(
  actor: SkillActor,
  id: string,
  status: SkillStatus,
  note = '',
): SkillDetailDto {
  const current = getSkill(actor.userId, id);
  if (!current) throw skillNotFoundError();
  assertStateTransition(current, status);
  const updated = withTransaction(() => {
    assertStateBudget(current.ownerUserId, current.status, status);
    return setSkillState(actor.userId, id, status, actor.userId);
  });
  invalidateForSkill(updated);
  record(actor, updated, `state:${status}`, stateNoteOf(updated, status, note));
  return detailOf(updated, dtoContext(actor));
}

/**
 * The note a transition writes, with the readiness verdict appended on a publish.
 *
 * Publishing is never blocked by the checklist - it is a human decision - but "this card went
 * live as weak, with these checks failing" becomes answerable from `skill_events` afterwards
 * (spec E §4.3.2-2, AC-E-16).
 */
function stateNoteOf(skill: Skill, status: SkillStatus, note: string): string {
  if (status !== 'published') return note;
  const config = loadAgentConfig();
  const report = skillReadiness(skill, {
    bodyMaxUnits: config.skill.bodyMaxUnits,
    compactCardUnits: SKILL_LIMITS.compactCardUnits,
  });
  const evidence = readinessEvidence(report);
  return note.trim().length > 0 ? `${note} · ${evidence}` : evidence;
}

export function memberRevisions(actor: SkillActor, id: string) {
  const skill = getSkill(actor.userId, id);
  if (!skill) throw skillNotFoundError();
  return listRevisions(skill.id);
}

export function restoreMemberRevision(actor: SkillActor, id: string, revision: number): SkillDetailDto {
  const restored = restoreRevision(actor.userId, id, revision);
  invalidateForSkill(restored);
  record(actor, restored, 'restore', `from v${revision}`);
  return detailOf(restored, dtoContext(actor));
}

export function offerMemberSkill(actor: SkillActor, id: string): SkillDetailDto {
  const skill = getSkill(actor.userId, id);
  if (!skill) throw skillNotFoundError();
  if (skill.status !== 'published') throw skillConflictError('publish the skill before sharing it');
  if (skill.shareState === 'offered') throw skillConflictError('this skill is already awaiting review');
  const updated = setShareState(actor.userId, id, 'offered');
  record(actor, updated, 'offer');
  return detailOf(updated, dtoContext(actor));
}

/**
 * Write a new import draft over an existing skill (spec R2 §4.6-c "refresh").
 *
 * It lives here, not in `jobs.ts`, because the semantics that matter - "the revision moves only
 * when the fingerprint moves" and "the version is stamped `import`" - are expressed by
 * `snapshotContent`, which is module-private. The caller must not re-assemble `updateSkillRow`
 * + `writeRevision` itself.
 *
 * @returns the refreshed skill, or `null` when the target row is gone - the caller then
 *   degrades to `create`, because the member's intent was "bring this page's content in",
 *   not "update a row that no longer exists"
 * @throws SkillError `SKILL_CONFLICT` when the target is archived (`updateMemberSkill` has the
 *   same rule) or when the draft's slug belongs to another row, plus the validation codes the
 *   draft may raise (`SKILL_VALIDATION`, `SKILL_TAG_REJECTED`, `SKILL_SECRET_DETECTED`)
 */
export function refreshSkillFromImport(
  actor: SkillActor,
  skillId: string,
  draft: SkillDraft,
  patch: { slug?: string; name?: string },
  note = '',
): Skill | null {
  const current = getSkill(actor.userId, skillId);
  if (!current) return null;
  if (current.status === 'archived') {
    throw skillConflictError('restore the skill from the archive before refreshing it');
  }
  const clean = validateSkillInput(
    {
      slug: patch.slug ?? current.slug,
      name: patch.name ?? draft.name,
      description: draft.description,
      whenToUse: draft.whenToUse,
      body: draft.body,
      license: draft.license,
      tags: draft.tags,
      sourceUrl: current.sourceUrl,
      note,
    },
    current,
  );
  const updated = updateSkillRow(actor.userId, current.id, clean);
  const next = snapshotContent(actor, current, updated, note, 'import');
  invalidateForSkill(next);
  record(actor, next, 'update', note || 'refreshed from an import');
  return next;
}

/* ---- attachments and share links (member and administrator) ------------------------ */

export function putSkillFile(actor: SkillActor, ownerUserId: string | null, id: string, input: IncomingSkillFile): SkillFileDto[] {
  const files = upsertFile(ownerUserId, id, input);
  const skill = anyScope(id);
  record(actor, skill, 'file:put', input.path);
  return files.map(toSkillFileDto);
}

export function removeSkillFile(actor: SkillActor, ownerUserId: string | null, id: string, path: string): SkillFileDto[] {
  const files = deleteFile(ownerUserId, id, path);
  record(actor, anyScope(id), 'file:delete', path);
  return files.map(toSkillFileDto);
}

export function mintShare(
  actor: SkillActor,
  ownerUserId: string | null,
  id: string,
  input: CreateShareInput,
): { share: SkillShareDto; token: string } {
  const minted = createShare(ownerUserId, id, input, actor.userId);
  record(actor, anyScope(id), 'share:create', minted.share.tokenHint);
  return {
    share: {
      id: minted.share.id,
      hint: minted.share.tokenHint,
      expiresAt: minted.share.expiresAt,
      maxUses: minted.share.maxUses,
      uses: minted.share.uses,
      revokedAt: minted.share.revokedAt,
      lastUsedAt: minted.share.lastUsedAt,
      createdAt: minted.share.createdAt,
    },
    token: minted.token,
  };
}

export function revokeShareLink(
  actor: SkillActor,
  ownerUserId: string | null,
  id: string,
  shareId: string,
): SkillShareDto {
  const share = revokeShare(ownerUserId, id, shareId);
  record(actor, anyScope(id), 'share:revoke', share.tokenHint);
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

export function sharesOf(ownerUserId: string | null, id: string): SkillShareDto[] {
  return listShares(ownerUserId, id).map((share) => ({
    id: share.id,
    hint: share.tokenHint,
    expiresAt: share.expiresAt,
    maxUses: share.maxUses,
    uses: share.uses,
    revokedAt: share.revokedAt,
    lastUsedAt: share.lastUsedAt,
    createdAt: share.createdAt,
  }));
}

/* ---- administrator surface --------------------------------------------------------- */

export interface AdminListOptions extends ListSkillOptions {
  scope?: 'user' | 'platform';
  owner?: string | null;
}

export function listAdminSkills(
  actor: SkillActor,
  options: AdminListOptions,
): { rows: SkillAdminListItemDto[]; nextCursor: string | null } {
  const context = dtoContext(actor);
  const owner = options.scope === 'user' ? options.owner ?? null : null;
  const result = owner === null ? listSkills(null, options) : listSkills(owner, options);
  return { rows: result.rows.map((skill) => adminListItemOf(skill, context)), nextCursor: result.nextCursor };
}

export function getAdminSkill(actor: SkillActor, id: string): SkillAdminDetailDto {
  return adminDetailOf(anyScope(id), dtoContext(actor));
}

export function createAdminSkill(actor: SkillActor, input: SkillInput): SkillAdminDetailDto {
  const clean = validateSkillInput({ ...input, source: inputSource(input) });
  const created = insertSkill(null, actor.userId, clean);
  writeRevision(created, 'admin', 'initial version');
  invalidateForSkill(created);
  record(actor, created, 'create', 'scope=platform');
  return adminDetailOf(created, dtoContext(actor));
}

export function updateAdminSkill(actor: SkillActor, id: string, patch: SkillInput): SkillAdminDetailDto {
  const current = anyScope(id);
  const clean = validateSkillInput(patch, current);
  const next = withTransaction(() => {
    const updated = updateSkillRow(current.ownerUserId, id, clean);
    const saved = isContentPatch(patch)
      ? snapshotContent(actor, current, updated, patch.note ?? '')
      : updated;
    if (isContentPatch(patch)) clearContentReviewFlag(saved, actor);
    return getSkillAnyScope(id) ?? saved;
  });
  invalidateForSkill(next);
  record(actor, next, 'update');
  return adminDetailOf(next, dtoContext(actor));
}

export function deleteAdminSkill(actor: SkillActor, id: string): void {
  const removed = anyScope(id);
  deleteSkillRow(removed.ownerUserId, id);
  invalidateForSkill(removed);
  record(actor, removed, 'delete');
}

export function setAdminSkillState(
  actor: SkillActor,
  id: string,
  status: SkillStatus,
  note = '',
): SkillAdminDetailDto {
  const current = anyScope(id);
  assertStateTransition(current, status);
  const updated = withTransaction(() => {
    assertStateBudget(current.ownerUserId, current.status, status);
    return setSkillState(current.ownerUserId, id, status, actor.userId);
  });
  invalidateForSkill(updated);
  record(actor, updated, `state:${status}`, stateNoteOf(updated, status, note));
  return adminDetailOf(updated, dtoContext(actor));
}

export function toggleAdminSkill(actor: SkillActor, id: string, enabled: boolean): SkillAdminDetailDto {
  const current = anyScope(id);
  const updated = setSkillFlags(current.ownerUserId, id, { enabled });
  invalidateForSkill(updated);
  record(actor, updated, enabled ? 'enable' : 'disable');
  return adminDetailOf(updated, dtoContext(actor));
}

/**
 * The administrator's pin switch. Without it the console's row pin button 400s on the admin
 * route (spec R2 R2-17): the client sends `{ pinned }` and the route had no branch for it.
 */
export function pinAdminSkill(actor: SkillActor, id: string, pinned: boolean): SkillAdminDetailDto {
  const current = anyScope(id);
  assertPinnable(current, pinned);
  if (pinned && !current.pinned && countPinned(current.ownerUserId) >= SKILL_LIMITS.pinnedMax) {
    throw skillConflictError(`at most ${SKILL_LIMITS.pinnedMax} skills may be pinned`);
  }
  const updated = setSkillFlags(current.ownerUserId, id, { pinned });
  invalidateForSkill(updated);
  record(actor, updated, pinned ? 'pin' : 'unpin');
  return adminDetailOf(updated, dtoContext(actor));
}

export function adminRevisions(id: string) {
  return listRevisions(anyScope(id).id);
}

export function restoreAdminRevision(actor: SkillActor, id: string, revision: number): SkillAdminDetailDto {
  const current = anyScope(id);
  const restored = restoreRevision(current.ownerUserId, id, revision);
  invalidateForSkill(restored);
  record(actor, restored, 'restore', `from v${revision}`);
  return adminDetailOf(restored, dtoContext(actor));
}

/** The review queue: members' `offered` rows, newest first, with enough text to judge. */
export function listOffers(share: 'offered' | 'adopted' | 'rejected'): SkillOfferDto[] {
  return queryAllOfferRows(share);
}

function queryAllOfferRows(share: 'offered' | 'adopted' | 'rejected'): SkillOfferDto[] {
  const rows = queryAll<{
    id: string;
    slug: string;
    name: string;
    description: string;
    when_to_use: string;
    owner_user_id: string | null;
    share_state: Skill['shareState'];
    status: SkillStatus;
    revision: number;
    updated_at: number;
    body: string;
  }>(
    `SELECT id, slug, name, description, when_to_use, owner_user_id, share_state, status, revision,
            updated_at, body
       FROM platform_skills
      WHERE scope = 'user' AND share_state = ?
      ORDER BY updated_at DESC LIMIT 100`,
    [share],
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    when: row.when_to_use,
    ownerUserId: row.owner_user_id,
    ownerName: displayNameOf(row.owner_user_id),
    shareState: row.share_state,
    status: row.status,
    version: Number(row.revision),
    updatedAt: Number(row.updated_at),
    bodyPreview: row.body.slice(0, 400),
  }));
}

/**
 * Adopt a member's skill into the platform library. It is a copy, not a reference (P2-9):
 * the owner's later edits do not reach the platform row, and attachments are not copied.
 */
export function adoptOffer(actor: SkillActor, id: string, reason: string): { skillId: string; offer: SkillOfferDto } {
  const source = anyScope(id);
  if (source.shareState !== 'offered') throw skillConflictError('this skill is not waiting for review');
  const clean = validateSkillInput(
    {
      slug: source.slug,
      name: source.name,
      description: source.description,
      whenToUse: source.whenToUse,
      body: source.body,
      license: source.license,
      tags: source.tags,
      models: source.models,
      tiers: source.tiers,
      source: 'adopted',
      sourceUrl: source.sourceUrl,
      note: reason,
    },
    undefined,
  );
  const created = insertSkill(null, actor.userId, clean);
  writeRevision(created, 'admin', `adopted from ${source.slug}`);
  setShareState(source.ownerUserId, source.id, 'adopted');
  invalidateForSkill(created);
  invalidateForSkill(source);
  record(actor, created, 'adopt', reason);
  record(actor, source, 'adopted', `platform copy ${created.slug}`);
  return { skillId: created.id, offer: offerOf(source.id) };
}

export function rejectOffer(actor: SkillActor, id: string, reason: string): SkillOfferDto {
  const source = anyScope(id);
  if (source.shareState !== 'offered') throw skillConflictError('this skill is not waiting for review');
  const trimmed = reason.trim();
  if (trimmed.length === 0) throw skillValidationError('reason', 'a rejection needs a short reason');
  const updated = setShareState(source.ownerUserId, source.id, 'rejected');
  record(actor, updated, 'reject', trimmed);
  return offerOf(source.id);
}

function offerOf(id: string): SkillOfferDto {
  const rows = queryAllOfferRows('offered').filter((row) => row.id === id);
  const direct = anyScope(id);
  return (
    rows[0] ?? {
      id: direct.id,
      slug: direct.slug,
      name: direct.name,
      description: direct.description,
      when: direct.whenToUse,
      ownerUserId: direct.ownerUserId,
      ownerName: displayNameOf(direct.ownerUserId),
      shareState: direct.shareState,
      status: direct.status,
      version: direct.revision,
      updatedAt: direct.updatedAt,
      bodyPreview: direct.body.slice(0, 400),
    }
  );
}

/* ---- settings, dry run, stats ------------------------------------------------------ */

/**
 * Every capacity the settings page has to explain, in one place (spec R2 C-08).
 *
 * It takes the acting user id, not a pre-computed count: the page must show *both* dimensions
 * (the caller's own archive and the platform archive), so a single number could not feed it.
 * `orphans` is the same assertion the maintenance beat runs, surfaced where a human can see it.
 */
function capsOf(actorId: string): SkillCapsDto {
  const total = queryOne<{ n: number }>('SELECT COALESCE(SUM(bytes), 0) AS n FROM platform_skills');
  return {
    skills: countLiveSkills(actorId),
    skillsCap: SKILL_LIMITS.perUserCap,
    platform: countLiveSkills(null),
    platformCap: SKILL_LIMITS.platformCap,
    archived: countArchivedSkills(actorId),
    archivedCap: SKILL_LIMITS.archivedCap,
    platformArchived: countArchivedSkills(null),
    platformArchivedCap: SKILL_LIMITS.platformArchivedCap,
    pinned: countPinned(null),
    pinnedCap: SKILL_LIMITS.pinnedMax,
    orphans: countOrphanRows(),
    bytes: Number(total?.n ?? 0),
  };
}

export function settingsView(actorId: string): SkillSettingsDto {
  const config = loadAgentConfig();
  return {
    config: config.skill,
    poolWarning: skillPoolWarningOf(config),
    caps: capsOf(actorId),
    fastModel: { label: config.fast.target ? JSON.stringify(config.fast.target) : null },
  };
}

export function updateSkillConfig(patch: unknown): SkillSettingsDto {
  const next = mergeAgentConfig(loadAgentConfig(), { skill: patch });
  saveAgentConfig(next);
  invalidateAgentConfigCache();
  return settingsView('');
}

function sentenceConversation(sentence: string): NeutralConversation {
  return {
    protocol: 'anthropic',
    messages: [{ role: 'user', text: sentence, toolCalls: [], toolResults: [] }],
    goal: sentence,
    lastUserText: sentence,
    lastUserBlock: sentence,
    tailKind: 'user_text',
    hasTools: false,
    toolNames: [],
    assistantTurns: 0,
  };
}

export interface DryRunInput {
  modelKey: string;
  tier: AgentTier;
  sentence: string;
  ownerUserId?: string | null;
}

/** The administrator's "what would ride along" - the same selection function as the live path. */
export function dryRun(input: DryRunInput): SkillDryRunDto {
  const config = loadAgentConfig();
  const docs: SkillDoc[] = loadDocsForDryRun(input.ownerUserId ?? null);
  const conv = sentenceConversation(input.sentence);
  const explanation = explainSkills(
    docs,
    {
      ownerUserId: input.ownerUserId ?? '',
      modelKey: input.modelKey,
      tier: input.tier,
      isAdmin: true,
      keyId: input.ownerUserId ?? 'dry-run',
    },
    conv,
    config,
  );
  const picks = explanation.picks.map((pick) => ({
    id: pick.id,
    slug: pick.slug,
    name: pick.name,
    when: pick.when,
    score: pick.score,
    pinned: pick.pinned,
    units: { full: unitsOf(pick.full), compact: unitsOf(pick.compact) },
  }));
  const units = picks.reduce((sum, pick) => sum + Math.min(pick.units.full, config.skill.bodyMaxUnits), 0);
  return {
    picks,
    excluded: explanation.excluded,
    units,
    wouldInject: picks.length > 0 && config.skill.enabled,
    topK: config.skill.retrieveTopK,
    budgetUnits: config.skill.budgetUnits,
  };
}

interface StatsRow {
  day: string;
  skill_id: string;
  hints: number;
  fetched: number;
  dropped: number;
  escalated: number;
  continued: number;
  slug: string | null;
  name: string | null;
}

interface StatsSkillRow {
  skill_id: string;
  hints: number;
  fetched: number;
  dropped: number;
  escalated: number;
  continued: number;
  slug: string | null;
  name: string | null;
  status: SkillStatus | null;
  helped: number | null;
  misleading: number | null;
  flagged: number | null;
}

/** The window's per-day rows: every source of `skill_usage_daily`, summed per (day, skill). */
function statsDays(since: string): StatsRow[] {
  return queryAll<StatsRow>(
    `SELECT u.day, u.skill_id, SUM(u.hints) AS hints, SUM(u.fetched) AS fetched, SUM(u.unmet) AS dropped,
            SUM(u.escalated) AS escalated, SUM(u.continued) AS continued,
            s.slug AS slug, s.name AS name
       FROM skill_usage_daily u
       LEFT JOIN platform_skills s ON s.id = u.skill_id
      WHERE u.day >= ?
      GROUP BY u.day, u.skill_id
      ORDER BY u.day DESC, hints DESC`,
    [since],
  );
}

/**
 * The window's per-skill rows, most hinted first (spec E §4.1.5).
 *
 * `LIMIT efficacySkillRowsMax + 1`: with `LIMIT 200` a library of exactly 200 skills is
 * indistinguishable from a truncated one, and the page would either lie or always shout
 * (spec E R-13). The extra row is thrown away - it only says "there is more".
 */
function statsSkillRows(since: string): { rows: SkillStatsSkillDto[]; truncated: boolean } {
  const limit = SKILL_LIMITS.efficacySkillRowsMax;
  const found = queryAll<StatsSkillRow>(
    `SELECT u.skill_id AS skill_id,
            SUM(u.hints) AS hints, SUM(u.fetched) AS fetched, SUM(u.unmet) AS dropped,
            SUM(u.escalated) AS escalated, SUM(u.continued) AS continued,
            s.slug AS slug, s.name AS name, s.status AS status,
            s.helped_count AS helped, s.misleading_count AS misleading, s.needs_review AS flagged
       FROM skill_usage_daily u
       LEFT JOIN platform_skills s ON s.id = u.skill_id
      WHERE u.day >= ?
      GROUP BY u.skill_id
      ORDER BY hints DESC, u.skill_id
      LIMIT ?`,
    [since, limit + 1],
  );
  const rows = found.slice(0, limit).map((row) => ({
    skillId: row.skill_id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    hints: Number(row.hints),
    fetched: Number(row.fetched),
    dropped: Number(row.dropped),
    escalated: Number(row.escalated),
    continued: Number(row.continued),
    helped: Number(row.helped ?? 0),
    misleading: Number(row.misleading ?? 0),
    flagged: Number(row.flagged ?? 0) === 1,
  }));
  return { rows, truncated: found.length > limit };
}

export function statsOf(days: 7 | 30 | 90): SkillStatsDto {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = statsDays(since);
  const totals = rows.reduce(
    (sum, row) => ({
      hints: sum.hints + Number(row.hints),
      fetched: sum.fetched + Number(row.fetched),
      dropped: sum.dropped + Number(row.dropped),
      escalated: sum.escalated + Number(row.escalated),
      continued: sum.continued + Number(row.continued),
    }),
    { hints: 0, fetched: 0, dropped: 0, escalated: 0, continued: 0 },
  );
  const bySkillRows = statsSkillRows(since);
  return {
    days: rows.map((row) => ({
      day: row.day,
      skillId: row.skill_id,
      slug: row.slug,
      hints: Number(row.hints),
      fetched: Number(row.fetched),
      dropped: Number(row.dropped),
      escalated: Number(row.escalated),
      continued: Number(row.continued),
    })),
    totals,
    // The original card still reads `top`; it keeps its shape and is derived from the same rows.
    top: bySkillRows.rows.slice(0, 10).map((row) => ({
      skillId: row.skillId,
      slug: row.slug,
      name: row.name,
      hints: row.hints,
      fetched: row.fetched,
    })),
    bySkill: bySkillRows.rows,
    truncated: bySkillRows.truncated,
    // In-process, 24-hour window, cleared on restart (L-R2-4): the page says so out loud.
    // Only the four `skill_*` reasons belong here; the rest are other features' gates.
    bySkip: skipCounters()
      .snapshot()
      .filter((row) => SKILL_SKIP_REASONS.includes(row.reason))
      .map((row) => ({ reason: row.reason, count: row.count })),
  };
}

export { scopeOfAgentPlan, explainSkills };
