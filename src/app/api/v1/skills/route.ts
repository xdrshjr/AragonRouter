/**
 * Client discovery index of the skill library (spec SK §7.4, AC-SK-27).
 *
 * A client asks once what it may use, then pulls the one skill it needs by slug. Visibility is
 * decided here: the platform library plus the key owner's own rows, published and enabled, and
 * - for a tier restricted key - only the rows granted to that tier. The model scope of a row is
 * deliberately not applied: this endpoint carries no model, so filtering on one would hide
 * skills the very same credential would receive on a real relay.
 */
import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { loadDocsFor, loadPlatformDocs } from '@/lib/agent/skills/cache';
import { toSkillClientItem, type SkillClientItemDto } from '@/lib/agent/skills/dto';
import type { Skill } from '@/lib/agent/skills/types';
import { resolveKeyAccess, type KeyAccess } from '@/lib/model-catalog';
import { DEFAULT_USER_TIER } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The whole index is meant to be read at once, so the ceiling is also the default (§7.4). */
const SKILL_LIMIT_DEFAULT = 20;
const SKILL_LIMIT_MAX = 20;

/** A stale or hostile `limit` must not decide the answer's size: clamp it, never reject it. */
function parseLimit(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return SKILL_LIMIT_DEFAULT;
  return Math.min(SKILL_LIMIT_MAX, Math.max(1, Math.trunc(parsed)));
}

/** `?q=` is a local lexical match and never a model call (§7.4). */
function matchesQuery(skill: Skill, query: string): boolean {
  if (query.length === 0) return true;
  const haystack = [skill.name, skill.description, skill.whenToUse, skill.tags.join(' ')]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

/**
 * The tier gate: an administrator and a system-level key resolve to an unrestricted scope and
 * see every row, while a member sees only the rows that name no tier or name theirs.
 */
function isTierVisible(skill: Skill, access: KeyAccess): boolean {
  if (!access.restricted) return true;
  if (skill.tiers === null) return true;
  return access.tier !== null && skill.tiers.includes(access.tier);
}

/** Published, enabled, owned by this caller, and granted to this caller's tier. */
function isVisible(skill: Skill, ownerUserId: string | null, access: KeyAccess): boolean {
  if (!skill.enabled) return false;
  if (skill.status !== 'published') return false;
  if (skill.scope === 'user' && skill.ownerUserId !== ownerUserId) return false;
  return isTierVisible(skill, access);
}

/**
 * `GET /api/v1/skills` - what this credential may use, in one answer.
 *
 * A system-level key (`ownerUserId === null`) sees the platform library only; any other key
 * sees the platform library plus the rows its owner wrote.
 *
 * @returns `200 {object:'list', data, has_more}`; the `401` of the authentication layer for a
 *   credential that does not resolve. The C4 `{data}` envelope is deliberately not used: this
 *   is the client plane, and `object:'list'` is the shape those clients already parse.
 */
export async function GET(request: Request): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  const ownerUserId = auth.apiKey.ownerUserId;

  let access: KeyAccess;
  try {
    access = resolveKeyAccess(auth.apiKey);
  } catch (error) {
    // Fail closed instead of answering 500: a tier lookup that cannot be trusted must narrow
    // the list, never widen it, and the caller still gets a usable index.
    console.error('[skills] unable to resolve the key tier:', error);
    access = { tier: DEFAULT_USER_TIER, restricted: true, userId: ownerUserId };
  }

  const docs = ownerUserId === null ? loadPlatformDocs() : loadDocsFor(ownerUserId);
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const limit = parseLimit(url.searchParams.get('limit'));

  const matched = docs
    .map((doc) => doc.item)
    .filter((skill) => isVisible(skill, ownerUserId, access) && matchesQuery(skill, query));
  const items: SkillClientItemDto[] = matched.slice(0, limit).map(toSkillClientItem);
  return jsonResponse({ object: 'list', data: items, has_more: matched.length > items.length });
}
