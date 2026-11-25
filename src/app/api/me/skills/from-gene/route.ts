/**
 * `POST /api/me/skills/from-gene` - turn one of the member's own skill genes into a draft
 * (spec E §4.5.3).
 *
 * The learn loop has been producing `type='skill'` genes with a `Steps:` / `Done when:` skeleton
 * and nowhere to put them: approving one only moved it into the inbox. This is the way out.
 *
 * @returns `201 {data:{skill}}` for a new draft, `200 {data:{skill}}` when this gene was already
 *   promoted and the skill still exists (idempotent, AC-E-17)
 */
import { ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { promoteGeneToSkill } from '@/lib/agent/skills/lifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

export async function POST(request: Request): Promise<Response> {
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const geneId = body.geneId;
    if (typeof geneId !== 'string' || geneId.trim().length === 0) {
      throw skillValidationError('geneId', 'geneId is required');
    }
    const actor = { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
    const result = promoteGeneToSkill(actor, geneId.trim());
    return ok({ skill: result.skill }, result.created ? 201 : 200, NO_STORE);
  });
}
