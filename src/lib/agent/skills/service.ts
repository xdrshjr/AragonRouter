/**
 * The route layer's single entry point (spec SK §8.1): each function validates, writes,
 * invalidates the cache, records an event and returns a DTO. Routes stay thin, so "who may
 * write what" lives in one place instead of twenty-eight.
 */
import { getAgentLayerMode } from '@/lib/env';
import { getUserById } from '@/lib/users';
import { queryAll } from '@/lib/db';
import {
  loadAgentConfig,
  mergeAgentConfig,
  saveAgentConfig,
  invalidateAgentConfigCache,
  type AgentConfig,
} from '@/lib/agent/config';
import type { AgentTier, NeutralConversation } from '@/lib/agent/types';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import {
  skillConflictError,
  skillNotFoundError,
  skillValidationError,
} from '@/lib/agent/skills/errors';
import { validateSkillInput, isContentPatch } from '@/lib/agent/skills/validate';
import {
  countPinned,
  countSkills,
  deleteSkillRow,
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
  type SkillSettingsDto,
  type SkillShareDto,
  type SkillStatsDto,
} from '@/lib/agent/skills/dto';
import type { Skill, SkillInput, SkillStatus } from '@/lib/agent/skills/types';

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

interface DtoContext {
  isAdmin: boolean;
  tier: AgentTier;
  masterEnabled: boolean;
}

function dtoContext(actor: SkillActor): DtoContext {
  const user = getUserById(actor.userId);
  return {
    isAdmin: actor.isAdmin,
    tier: user?.tier ?? 'basic',
    masterEnabled: isMasterEnabled(loadAgentConfig()),
  };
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

function detailOf(skill: Skill, context: DtoContext): SkillDetailDto {
  return toSkillDetail(skill, context, {
    files: listFiles(skill.id),
    revisions: listRevisions(skill.id),
    shares: listShares(skill.ownerUserId, skill.id),
  });
}

function adminDetailOf(skill: Skill, context: DtoContext): SkillAdminDetailDto {
  return toSkillAdminDetail(skill, context, {
    files: listFiles(skill.id),
    revisions: listRevisions(skill.id),
    shares: listShares(skill.ownerUserId, skill.id),
    ownerName: displayNameOf(skill.ownerUserId),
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

/** The revision counter moves only when the visible text changed (AC-SK-17). */
function snapshotContent(actor: SkillActor, before: Skill, after: Skill, note: string): Skill {
  if (after.fingerprint === before.fingerprint) return after;
  const next = { ...after, revision: before.revision + 1 };
  setRevisionNumber(after.id, next.revision);
  writeRevision(next, actor.isAdmin && after.scope === 'platform' ? 'admin' : 'owner', note);
  return next;
}

/** Load a row by id regardless of scope; used by the administrator surface only. */
function anyScope(id: string): Skill {
  const skill = getSkillAnyScope(id);
  if (!skill) throw skillNotFoundError();
  return skill;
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
  const updated = updateSkillRow(actor.userId, id, clean);
  const next = isContentPatch(patch) ? snapshotContent(actor, current, updated, patch.note ?? '') : updated;
  invalidateForSkill(next);
  record(actor, next, 'update');
  return detailOf(next, dtoContext(actor));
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
  if (pinned && countPinned(actor.userId) >= SKILL_LIMITS.pinnedMax) {
    throw skillConflictError(`at most ${SKILL_LIMITS.pinnedMax} skills may be pinned`);
  }
  const updated = setSkillFlags(actor.userId, id, { pinned });
  invalidateForSkill(updated);
  record(actor, updated, pinned ? 'pin' : 'unpin');
  return detailOf(updated, dtoContext(actor));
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
  const updated = setSkillState(actor.userId, id, status, actor.userId);
  if (status === 'published') {
    const next = { ...updated, revision: current.revision + 1 };
    setRevisionNumber(updated.id, next.revision);
    writeRevision(next, 'owner', note || 'published');
    invalidateForSkill(next);
    record(actor, next, 'state:published', note);
    return detailOf(next, dtoContext(actor));
  }
  invalidateForSkill(updated);
  record(actor, updated, `state:${status}`, note);
  return detailOf(updated, dtoContext(actor));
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
  const updated = updateSkillRow(current.ownerUserId, id, clean);
  const next = isContentPatch(patch) ? snapshotContent(actor, current, updated, patch.note ?? '') : updated;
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
  const updated = setSkillState(current.ownerUserId, id, status, actor.userId);
  invalidateForSkill(updated);
  record(actor, updated, `state:${status}`, note);
  return adminDetailOf(updated, dtoContext(actor));
}

export function toggleAdminSkill(actor: SkillActor, id: string, enabled: boolean): SkillAdminDetailDto {
  const current = anyScope(id);
  const updated = setSkillFlags(current.ownerUserId, id, { enabled });
  invalidateForSkill(updated);
  record(actor, updated, enabled ? 'enable' : 'disable');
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

function capsOf(perUser: number): SkillCapsDto {
  const rows = queryAll<{ bytes: number }>('SELECT bytes FROM platform_skills');
  return {
    skills: perUser,
    skillsCap: SKILL_LIMITS.perUserCap,
    platform: countSkills(null),
    platformCap: SKILL_LIMITS.platformCap,
    pinned: countPinned(null),
    pinnedCap: SKILL_LIMITS.pinnedMax,
    bytes: rows.reduce((sum, row) => sum + Number(row.bytes), 0),
  };
}

export function settingsView(actorId: string): SkillSettingsDto {
  const config = loadAgentConfig();
  return {
    config: config.skill,
    poolWarning: skillPoolWarningOf(config),
    caps: capsOf(countSkills(actorId)),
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

export function statsOf(days: 7 | 30 | 90): SkillStatsDto {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = queryAll<{
    day: string;
    skill_id: string;
    hints: number;
    fetched: number;
    unmet: number;
    slug: string | null;
    name: string | null;
  }>(
    `SELECT u.day, u.skill_id, SUM(u.hints) AS hints, SUM(u.fetched) AS fetched, SUM(u.unmet) AS unmet,
            s.slug AS slug, s.name AS name
       FROM skill_usage_daily u
       LEFT JOIN platform_skills s ON s.id = u.skill_id
      WHERE u.day >= ?
      GROUP BY u.day, u.skill_id
      ORDER BY u.day DESC, hints DESC`,
    [since],
  );
  const totals = rows.reduce(
    (sum, row) => ({
      hints: sum.hints + Number(row.hints),
      fetched: sum.fetched + Number(row.fetched),
      unmet: sum.unmet + Number(row.unmet),
    }),
    { hints: 0, fetched: 0, unmet: 0 },
  );
  const bySkill = new Map<string, { skillId: string; slug: string | null; name: string | null; hints: number; fetched: number }>();
  for (const row of rows) {
    const entry = bySkill.get(row.skill_id) ?? {
      skillId: row.skill_id,
      slug: row.slug,
      name: row.name,
      hints: 0,
      fetched: 0,
    };
    entry.hints += Number(row.hints);
    entry.fetched += Number(row.fetched);
    bySkill.set(row.skill_id, entry);
  }
  return {
    days: rows.map((row) => ({
      day: row.day,
      skillId: row.skill_id,
      slug: row.slug,
      hints: Number(row.hints),
      fetched: Number(row.fetched),
      unmet: Number(row.unmet),
    })),
    totals,
    top: [...bySkill.values()].sort((a, b) => b.hints - a.hints).slice(0, 10),
  };
}

export { scopeOfAgentPlan, explainSkills };
