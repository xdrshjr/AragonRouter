/**
 * The skill index (spec SK §5.7, P0-1 - the one part that must not copy `guidance/cache.ts`).
 *
 * `agent_org_guidance` is a global table, which is why a single process-wide slot is safe
 * there. Skills carry `owner_user_id`, so a shared slot would hand A's private skill to B.
 * Therefore two tiers:
 *
 *  1. the platform tier - `scope='platform' AND status='published' AND enabled=1` - in one
 *     process slot (it is global by definition);
 *  2. the member tier - `Map<ownerUserId, docs>` - one slot per owner, never shared.
 *
 * Both expire after 60 s, both cap their row count, a write invalidates the tier it touched,
 * and any read failure returns an empty set rather than throwing (§4.3-2, fail-open).
 */
import { queryAll } from '@/lib/db';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import { buildDoc, type IndexedDoc } from '@/lib/agent/gene/rank';
import { toSkill, type SkillRow } from '@/lib/agent/skills/rows';
import type { Skill } from '@/lib/agent/skills/types';

export type SkillDoc = IndexedDoc<Skill>;

interface Slot {
  at: number;
  docs: SkillDoc[];
}

let platformSlot: Slot | null = null;
const userSlots = new Map<string, Slot>();

function toDoc(skill: Skill, storedVec: string | null): SkillDoc {
  const tags = skill.tags.join(' ');
  return buildDoc(
    skill,
    [
      { text: skill.name, weight: 3 },
      { text: skill.whenToUse, weight: 3 },
      { text: tags, weight: 2 },
      { text: `${skill.description} ${skill.body.slice(0, 400)}`, weight: 1 },
    ],
    `${skill.name} ${skill.whenToUse} ${tags} ${skill.description} ${skill.body.slice(0, 400)}`,
    storedVec,
    { prior: 0, pinned: skill.pinned, scopeKey: null, tags: skill.tags },
  );
}

function rowsToDocs(rows: readonly SkillRow[]): SkillDoc[] {
  return rows.map((row) => toDoc(toSkill(row), row.vec));
}

function fresh(slot: Slot | null, now: number): boolean {
  return slot !== null && now - slot.at < AGENT_LIMITS.indexCacheTtlMs;
}

/** The platform library, enabled and published, in one process slot. */
export function loadPlatformDocs(now: number = Date.now()): SkillDoc[] {
  if (fresh(platformSlot, now)) return (platformSlot as Slot).docs;
  try {
    const rows = queryAll<SkillRow>(
      `SELECT * FROM platform_skills
        WHERE scope = 'platform' AND status = 'published' AND enabled = 1
        ORDER BY pinned DESC, created_at ASC, id ASC LIMIT ?`,
      [AGENT_LIMITS.indexRowCap],
    );
    const docs = rowsToDocs(rows);
    platformSlot = { at: now, docs };
    return docs;
  } catch (error) {
    console.error('[skills] platform index read failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

/** One member's own library. The key is the owner, and nothing else may fill this slot. */
export function loadUserDocs(ownerUserId: string, now: number = Date.now()): SkillDoc[] {
  const hit = userSlots.get(ownerUserId);
  if (fresh(hit ?? null, now)) return (hit as Slot).docs;
  try {
    const rows = queryAll<SkillRow>(
      `SELECT * FROM platform_skills
        WHERE scope = 'user' AND owner_user_id = ? AND status = 'published' AND enabled = 1
        ORDER BY pinned DESC, created_at ASC, id ASC LIMIT ?`,
      [ownerUserId, SKILL_LIMITS.perUserCap],
    );
    const docs = rowsToDocs(rows);
    userSlots.set(ownerUserId, { at: now, docs });
    if (userSlots.size > AGENT_LIMITS.indexUserCap) {
      const oldest = [...userSlots.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) userSlots.delete(oldest[0]);
    }
    return docs;
  } catch (error) {
    console.error('[skills] user index read failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

/** Both tiers for one caller: platform rows first, then the member's own (§5.7). */
export function loadDocsFor(ownerUserId: string, now: number = Date.now()): SkillDoc[] {
  return [...loadPlatformDocs(now), ...loadUserDocs(ownerUserId, now)];
}

/** Every row the administrator's dry-run may explain: platform plus one optional owner. */
export function loadAllDocs(ownerUserId: string | null, now: number = Date.now()): SkillDoc[] {
  try {
    const rows = queryAll<SkillRow>(
      `SELECT * FROM platform_skills
        WHERE scope = 'platform' OR (scope = 'user' AND owner_user_id = ?)
        ORDER BY pinned DESC, created_at ASC, id ASC LIMIT ?`,
      [ownerUserId, AGENT_LIMITS.indexRowCap],
    );
    return rowsToDocs(rows);
  } catch (error) {
    console.error('[skills] dry-run index read failed:', error instanceof Error ? error.message : error);
    return [];
  }
}

export function invalidateSkillCache(): void {
  platformSlot = null;
}

export function invalidateSkillUserCache(ownerUserId: string): void {
  userSlots.delete(ownerUserId);
}

/** Every write calls this: the row may have changed scope and status at once. */
export function invalidateForSkill(skill: Pick<Skill, 'scope' | 'ownerUserId'>): void {
  if (skill.scope === 'platform') invalidateSkillCache();
  else if (skill.ownerUserId) invalidateSkillUserCache(skill.ownerUserId);
}

export function resetSkillCacheForTests(): void {
  platformSlot = null;
  userSlots.clear();
}
