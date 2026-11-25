/**
 * The full `SKILL.md` of one visible skill (spec SK §7.4, the L2 pull).
 *
 * The visibility set is exactly the one the index shows: platform rows plus the key owner's own
 * rows, published and enabled, tier filtered. A slug that belongs to somebody else's private
 * skill answers the same 404 an unknown slug answers, so this endpoint is never an existence
 * oracle (AC-SK-06).
 */
import { authorizeClientRequest, jsonResponse } from '@/lib/api-helpers';
import { loadDocsFor, loadPlatformDocs } from '@/lib/agent/skills/cache';
import { buildSkillMarkdown } from '@/lib/agent/skills/frontmatter';
import { recordSkillFetched } from '@/lib/agent/skills/select';
import type { Skill } from '@/lib/agent/skills/types';
import { sha256Hex } from '@/lib/agent/text';
import { resolveKeyAccess, type KeyAccess } from '@/lib/model-catalog';
import { DEFAULT_USER_TIER } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SkillRouteContext {
  params: Promise<{ slug: string }>;
}

const CONTENT_TYPE = 'text/markdown; charset=utf-8';
const CACHE_CONTROL = 'private, max-age=60';
const WEAK_TAG = /^W\//;

/** One body for "somebody else's private skill" and "no such slug" (§7.4). */
function notFound(): Response {
  return jsonResponse({ error: { message: 'skill not found', code: 'SKILL_NOT_FOUND' } }, 404);
}

/**
 * The tier gate, duplicated from the index on purpose: both files must agree on what "visible"
 * means, and a shared helper would have to live outside a route module that Next owns.
 */
function isTierVisible(skill: Skill, access: KeyAccess): boolean {
  if (!access.restricted) return true;
  if (skill.tiers === null) return true;
  return access.tier !== null && skill.tiers.includes(access.tier);
}

function isVisible(skill: Skill, ownerUserId: string | null, access: KeyAccess): boolean {
  if (!skill.enabled) return false;
  if (skill.status !== 'published') return false;
  if (skill.scope === 'user' && skill.ownerUserId !== ownerUserId) return false;
  return isTierVisible(skill, access);
}

/** The wire body: frontmatter plus body, never an owner id, a counter or an attachment. */
function markdownOf(skill: Skill): string {
  return buildSkillMarkdown({
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    license: skill.license,
    tags: skill.tags,
    frontmatter: skill.frontmatter,
    body: skill.body,
  });
}

/** `If-None-Match` against our single strong tag; a weak candidate still matches (§7.4). */
function matchesEntityTag(header: string | null, entityTag: string): boolean {
  if (header === null) return false;
  return header
    .split(',')
    .map((candidate) => candidate.trim().replace(WEAK_TAG, ''))
    .some((candidate) => candidate === '*' || candidate === entityTag);
}

/** Bookkeeping never fails a read: a counter write must not withhold the skill body. */
function countFetched(skillId: string): void {
  try {
    recordSkillFetched(skillId);
  } catch (error) {
    console.warn('[skills] unable to count a skill fetch:', error);
  }
}

/**
 * `GET /api/v1/skills/{slug}` - the Markdown a client can drop into its own skill folder.
 *
 * The read is counted in both the `200` and the `304` answer, because a revalidation is a real
 * "I want to look at this" (spec §7.4).
 *
 * @returns `200 text/markdown` with `ETag` / `Cache-Control: private, max-age=60`;
 *   `304` with the same cache headers on a matching `If-None-Match`;
 *   `404 {error:{message:'skill not found', code:'SKILL_NOT_FOUND'}}` when not visible.
 */
export async function GET(request: Request, context: SkillRouteContext): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  const ownerUserId = auth.apiKey.ownerUserId;

  let access: KeyAccess;
  try {
    access = resolveKeyAccess(auth.apiKey);
  } catch (error) {
    // Fail closed: an untrusted tier lookup narrows the visible set instead of widening it.
    console.error('[skills] unable to resolve the key tier:', error);
    access = { tier: DEFAULT_USER_TIER, restricted: true, userId: ownerUserId };
  }

  const { slug } = await context.params;
  const wanted = slug.trim().toLowerCase();
  const docs = ownerUserId === null ? loadPlatformDocs() : loadDocsFor(ownerUserId);
  const skill = docs
    .map((doc) => doc.item)
    .find((item) => item.slug.toLowerCase() === wanted && isVisible(item, ownerUserId, access));
  if (!skill) return notFound();

  const markdown = markdownOf(skill);
  const etag = `"${sha256Hex(markdown).slice(0, 16)}"`;
  countFetched(skill.id);

  if (matchesEntityTag(request.headers.get('if-none-match'), etag)) {
    return new Response(null, {
      status: 304,
      headers: { 'content-type': CONTENT_TYPE, etag, 'cache-control': CACHE_CONTROL },
    });
  }
  return new Response(markdown, {
    status: 200,
    headers: {
      'content-type': CONTENT_TYPE,
      etag,
      'cache-control': CACHE_CONTROL,
      'content-length': String(Buffer.byteLength(markdown, 'utf8')),
    },
  });
}
