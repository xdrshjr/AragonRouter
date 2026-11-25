/**
 * Skill-side constants that are not shared with the agent layer, plus the re-exports the
 * domain modules import from here so a single import path names the feature's numbers.
 */
export { SKILL_CARD_VERSION, SKILL_DIRECT_PLAN, SKILL_LIMITS } from '@/lib/agent/limits';

/** A slug is lowercase ASCII, starts alphanumeric, and is 2..64 characters (spec SK 5.4.3). */
export const SKILL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Attachment paths: a known folder, then a safe relative tail without `..` (spec SK 5.10). */
export const SKILL_FILE_PATH_PATTERN = /^(references|scripts|assets)\/[A-Za-z0-9._/-]{1,180}$/;

/** The header name a client uses to switch skills off, or to promote up to three slugs. */
export const AGENT_SKILL_HEADER = 'x-aragon-skills';

/** How many slugs a request may promote: ordering only, never a gate exemption. */
export const SKILL_HEADER_SLUGS_MAX = 3;

export function isValidSkillSlug(value: string): boolean {
  return SKILL_SLUG_PATTERN.test(value);
}

export function isValidSkillFilePath(value: string): boolean {
  if (!SKILL_FILE_PATH_PATTERN.test(value)) return false;
  return !value.split('/').includes('..');
}

/** A filesystem name (an uploaded filename) turned into a candidate slug. */
export function slugFromName(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const trimmed = base.slice(0, 64).replace(/-+$/g, '');
  return trimmed.length >= 2 ? trimmed : '';
}
