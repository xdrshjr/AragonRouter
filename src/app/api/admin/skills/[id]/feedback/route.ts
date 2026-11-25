/**
 * `POST /api/admin/skills/{id}/feedback` - an administrator rates any row, platform or a
 * member's (spec E §4.2.4).
 *
 * It exists because an administrator is the one person who can judge a platform skill before it
 * reaches anybody - and because a shared vocabulary is only shared if every surface has it.
 */
import { ok } from '@/lib/api-helpers';
import { adminFeedbackTarget, applySkillFeedback } from '@/lib/agent/skills/feedback';
import { readSkillBody, readSkillNote, readSkillVerdict, withSkillAdmin } from '@/lib/agent/skills/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const verdict = readSkillVerdict(body.verdict);
    const note = readSkillNote(body.note);
    const actor = { userId: auth.user.id, isAdmin: true };
    const skill = adminFeedbackTarget(id);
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
