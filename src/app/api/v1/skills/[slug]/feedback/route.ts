/**
 * `POST /api/v1/skills/{slug}/feedback` - a client (or the Agent it drives) reports whether a
 * delivered card worked (spec E §4.2.4).
 *
 * The slug is resolved with the *same* visibility rule the L2 pull uses
 * (`skills/visibility.ts`), so "I can read this skill" and "I may rate it" cannot diverge, and a
 * slug that belongs to somebody else's private skill answers the very same 404 an unknown slug
 * answers - this endpoint is never an existence oracle (AC-E-09).
 */
import { authorizeClientRequest } from '@/lib/api-helpers';
import { loadDocsFor, loadPlatformDocs } from '@/lib/agent/skills/cache';
import { applySkillFeedback } from '@/lib/agent/skills/feedback';
import { SkillError } from '@/lib/agent/skills/errors';
import {
  readSkillBody,
  readSkillNote,
  readSkillVerdict,
  skillErrorResponse,
  skillFail,
} from '@/lib/agent/skills/http';
import { isVisible } from '@/lib/agent/skills/visibility';
import { resolveKeyAccess, type KeyAccess } from '@/lib/model-catalog';
import { DEFAULT_USER_TIER } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ slug: string }>;
}

/** Byte-for-byte the same body the L2 route answers for a missing skill. */
function notFound(): Response {
  return skillFail('SKILL_NOT_FOUND', 'skill not found', 404);
}

/** Fail closed: an untrusted tier lookup narrows the visible set instead of widening it. */
function accessOf(ownerUserId: string | null, apiKey: unknown): KeyAccess {
  try {
    return resolveKeyAccess(apiKey as Parameters<typeof resolveKeyAccess>[0]);
  } catch (error) {
    console.error('[skills] unable to resolve the key tier:', error);
    return { tier: DEFAULT_USER_TIER, restricted: true, userId: ownerUserId };
  }
}

/**
 * Record one verdict.
 *
 * @returns `200 {data:{helped, misleading, flagged, pinCleared}}` - counts only. The full skill
 *   is deliberately not returned: a write must not look like a read, and the body is not this
 *   endpoint's business (spec E §4.2.4)
 */
export async function POST(request: Request, context: Params): Promise<Response> {
  const auth = authorizeClientRequest(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await readSkillBody(request);
    const verdict = readSkillVerdict(body.verdict);
    const note = readSkillNote(body.note);
    const ownerUserId = auth.apiKey.ownerUserId;
    const access = accessOf(ownerUserId, auth.apiKey);
    const { slug } = await context.params;
    const wanted = slug.trim().toLowerCase();
    const docs = ownerUserId === null ? loadPlatformDocs() : loadDocsFor(ownerUserId);
    const skill = docs
      .map((doc) => doc.item)
      .find((item) => item.slug.toLowerCase() === wanted && isVisible(item, ownerUserId, access));
    if (!skill) return notFound();
    const result = applySkillFeedback(skill, {
      verdict,
      actor: null,
      actorKeyId: auth.apiKey.id,
      note,
    });
    return Response.json(
      {
        data: {
          helped: result.helped,
          misleading: result.misleading,
          flagged: result.flagged,
          pinCleared: result.pinCleared,
        },
      },
      { status: 200, headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof SkillError) return skillErrorResponse(error);
    throw error;
  }
}
