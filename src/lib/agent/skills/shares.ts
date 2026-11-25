/**
 * Read-only share links (spec SK 5.11, AC-SK-19): `arsk_<32hex>`, stored as sha256 only, with a
 * 30 day ceiling, an optional use cap and a revoke. Expired, revoked, exhausted, archived and
 * unknown all answer the same 404, so a link is never an existence oracle.
 */
import { execute, queryAll, queryOne } from '@/lib/db';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { newId, newShareToken, hashShareToken } from '@/lib/agent/skills/ids';
import { skillConflictError, skillNotFoundError, skillValidationError } from '@/lib/agent/skills/errors';
import { getSkill, getSkillAnyScope } from '@/lib/agent/skills/repository';
import { toShare, type SkillShareRow } from '@/lib/agent/skills/rows';
import type { Skill, SkillShare } from '@/lib/agent/skills/types';

const DAY_MS = 86_400_000;

export function listShares(ownerUserId: string | null, skillId: string): SkillShare[] {
  const skill = getSkill(ownerUserId, skillId);
  if (!skill) throw skillNotFoundError();
  return queryAll<SkillShareRow>('SELECT * FROM skill_share_links WHERE skill_id = ? ORDER BY created_at DESC', [
    skill.id,
  ]).map(toShare);
}

export interface CreateShareInput {
  expiresInDays?: number;
  maxUses?: number | null;
}

/**
 * Mint a link. The plaintext token is returned exactly once and never stored.
 *
 * @throws SkillError `SKILL_VALIDATION` on a bad day/use count, `SKILL_CONFLICT` when the
 *   skill is not published, `SKILL_NOT_FOUND` for a foreign id
 */
export function createShare(
  ownerUserId: string | null,
  skillId: string,
  input: CreateShareInput,
  actorId: string,
  now: number = Date.now(),
): { share: SkillShare; token: string } {
  const skill = getSkill(ownerUserId, skillId);
  if (!skill) throw skillNotFoundError();
  if (skill.status !== 'published') {
    throw skillConflictError('only a published skill can be shared');
  }
  const days = input.expiresInDays ?? 7;
  if (!Number.isInteger(days) || days < 1 || days > SKILL_LIMITS.shareTtlDaysMax) {
    throw skillValidationError('expiresInDays', `expiresInDays must be 1..${SKILL_LIMITS.shareTtlDaysMax}`);
  }
  const maxUses = input.maxUses ?? null;
  if (maxUses !== null) {
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > SKILL_LIMITS.shareMaxUsesMax) {
      throw skillValidationError('maxUses', `maxUses must be 1..${SKILL_LIMITS.shareMaxUsesMax} or null`);
    }
  }
  const minted = newShareToken();
  const id = newId('sksh');
  execute(
    `INSERT INTO skill_share_links
       (id, skill_id, token_hash, token_hint, created_by, expires_at, max_uses, uses, revoked_at,
        last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)`,
    [id, skill.id, minted.hash, minted.hint, actorId, now + days * DAY_MS, maxUses, now],
  );
  const share = getShareById(id);
  if (!share) throw new Error('the share row vanished after insert');
  return { share, token: minted.token };
}

function getShareById(id: string): SkillShare | null {
  const row = queryOne<SkillShareRow>('SELECT * FROM skill_share_links WHERE id = ?', [id]);
  return row ? toShare(row) : null;
}

/** Revoke one link; revoking twice is a no-op that keeps the original timestamp. */
export function revokeShare(
  ownerUserId: string | null,
  skillId: string,
  shareId: string,
  now: number = Date.now(),
): SkillShare {
  const skill = getSkill(ownerUserId, skillId);
  if (!skill) throw skillNotFoundError();
  const row = queryOne<SkillShareRow>('SELECT * FROM skill_share_links WHERE id = ? AND skill_id = ?', [
    shareId,
    skill.id,
  ]);
  if (!row) throw skillNotFoundError('share link');
  if (row.revoked_at === null) {
    execute('UPDATE skill_share_links SET revoked_at = ? WHERE id = ?', [now, shareId]);
  }
  const share = getShareById(shareId);
  if (!share) throw skillNotFoundError('share link');
  return share;
}

export interface ResolvedShare {
  share: SkillShare;
  skill: Skill;
}

/**
 * Read a link for the public route: one `null` for every failure mode, and the use is counted
 * in the same transaction that validated it.
 */
export function resolveShareToken(token: string, now: number = Date.now()): ResolvedShare | null {
  if (!/^arsk_[0-9a-f]{32}$/.test(token)) return null;
  const row = queryOne<SkillShareRow>('SELECT * FROM skill_share_links WHERE token_hash = ?', [
    hashShareToken(token),
  ]);
  if (!row) return null;
  const share = toShare(row);
  if (share.revokedAt !== null) return null;
  if (share.expiresAt <= now) return null;
  const skill = getSkillAnyScope(share.skillId);
  if (!skill || skill.status !== 'published') return null;
  // The use cap is enforced by the write itself, never by the read above: two concurrent
  // requests on a capped link would both pass a `uses < max_uses` comparison and both
  // increment, so the link would be usable one extra time per overlapping request (spec
  // SK 5.11). A zero-row update means "somebody else took the last use".
  const consumed = execute(
    `UPDATE skill_share_links SET uses = uses + 1, last_used_at = ?
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
        AND (max_uses IS NULL OR uses < max_uses)`,
    [now, share.id, now],
  );
  if (consumed.changes === 0) return null;
  return { share: { ...share, uses: share.uses + 1, lastUsedAt: now }, skill };
}

/** Maintenance: drop expired and revoked links a week after they stopped working. */
export function pruneShareLinks(now: number = Date.now()): number {
  const cutoff = now - 7 * DAY_MS;
 return execute(
    'DELETE FROM skill_share_links WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)',
    [cutoff, cutoff],
  ).changes;
}
