/**
 * "May this key see this skill?" (spec E §4.2.4, R-07).
 *
 * It was two private functions inside `src/app/api/v1/skills/[slug]/route.ts`, duplicating the
 * index on purpose because nothing else needed them. The feedback route needs exactly the same
 * answer, and a third copy would drift - so the rule now lives here, the route imports it, and
 * the client feedback surface cannot disagree with what the client can read.
 *
 * Only the decision is shared: `KeyAccess` comes from the model catalog, the skill from the
 * repository. Nothing here reads the database.
 */
import type { KeyAccess } from '@/lib/model-catalog';
import type { Skill } from '@/lib/agent/skills/types';

/**
 * The tier gate.
 *
 * An unrestricted key (system level, or an administrator's own) sees every skill; a restricted
 * one sees a skill whose tier list is `null` (no restriction) or names its own tier.
 */
export function isTierVisible(skill: Pick<Skill, 'tiers'>, access: KeyAccess): boolean {
  if (!access.restricted) return true;
  if (skill.tiers === null) return true;
  return access.tier !== null && skill.tiers.includes(access.tier);
}

/**
 * The visibility set of the L2 pull and of anything else a client reaches by slug: enabled,
 * published, mine-or-platform, and inside the key's tier.
 *
 * @param ownerUserId the key owner, `null` for a system-level key - which then sees platform
 *   rows only, exactly as it does in the index
 */
export function isVisible(
  skill: Pick<Skill, 'enabled' | 'status' | 'scope' | 'ownerUserId' | 'tiers'>,
  ownerUserId: string | null,
  access: KeyAccess,
): boolean {
  if (!skill.enabled) return false;
  if (skill.status !== 'published') return false;
  if (skill.scope === 'user' && skill.ownerUserId !== ownerUserId) return false;
  return isTierVisible(skill, access);
}
