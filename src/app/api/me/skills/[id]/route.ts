import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import {
  deleteMemberSkill,
  getMemberSkill,
  updateMemberSkill,
  type SkillActor,
} from '@/lib/agent/skills/service';
import type { SkillInput } from '@/lib/agent/skills/types';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A member's own skill: never cacheable, never shared between accounts. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

/** A delete is irreversible, so the caller has to say so out loud. */
function requireConfirm(request: Request): void {
  const confirm = new URL(request.url).searchParams.get('confirm');
  if (confirm !== 'true') {
    throw new SkillError('SKILL_VALIDATION', 'confirm=true is required', { field: 'confirm' });
  }
}

/** One skill with its body, attachments index, revisions and share links. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (_incoming, auth) =>
    ok(getMemberSkill(actorOf(auth), id), 200, NO_STORE),
  );
}

/**
 * Patch a skill. Omitted fields stay as they are; a body change also moves the revision
 * counter (the service decides that, not this route).
 */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    return ok(updateMemberSkill(actorOf(auth), id, body as SkillInput), 200, NO_STORE);
  });
}

/** Delete one skill and everything that hangs off it; `?confirm=true` is mandatory. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, (incoming, auth) => {
    requireConfirm(incoming);
    deleteMemberSkill(actorOf(auth), id);
    return ok({ deleted: true }, 200, NO_STORE);
  });
}
