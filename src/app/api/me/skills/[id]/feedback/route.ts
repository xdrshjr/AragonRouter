/**
 * `POST /api/me/skills/{id}/feedback` - a member rates their own row, or a platform skill they
 * can actually see (spec E §4.2.4, R-04).
 *
 * The two-level resolution is the point: `getSkill` is owner-scoped, so without the second step
 * a member could only ever rate their own skills - and the platform library is exactly what the
 * counters are for. Both misses answer the same 404, so the route never reveals whether a row
 * exists.
 */
import { ok } from '@/lib/api-helpers';
import { applySkillFeedback, memberFeedbackTarget } from '@/lib/agent/skills/feedback';
import { readSkillBody, readSkillNote, readSkillVerdict, withSkillMember } from '@/lib/agent/skills/http';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every answer here is a verdict write: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth: AuthContext) => {
    const body = await readSkillBody(incoming);
    const verdict = readSkillVerdict(body.verdict);
    const note = readSkillNote(body.note);
    const actor = { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
    const skill = memberFeedbackTarget(actor, id);
    const result = applySkillFeedback(skill, { verdict, actor, actorKeyId: null, note });
    return ok(
      {
        helped: result.helped,
        misleading: result.misleading,
        flagged: result.flagged,
        pinCleared: result.pinCleared,
      },
      200,
      NO_STORE,
    );
  });
}
