import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import {
  deleteAdminSkill,
  getAdminSkill,
  updateAdminSkill,
  type SkillActor,
} from '@/lib/agent/skills/service';
import type { SkillInput } from '@/lib/agent/skills/types';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/** `withSkillAdmin` has already proven an active administrator, so the actor is never a member. */
function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: true };
}

/** A destructive delete has to be asked for explicitly: `?confirm=true`. */
function requireConfirm(request: Request): void {
  if (new URL(request.url).searchParams.get('confirm') !== 'true') {
    throw new SkillError('SKILL_VALIDATION', 'confirm=true is required', { field: 'confirm' });
  }
}

/** One row of either library, with its attachments, revisions and share links. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (_incoming, auth) => ok(getAdminSkill(actorOf(auth), id)));
}

/** Partial update; a patch that changes the visible text also moves the revision counter. */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    return ok(updateAdminSkill(actorOf(auth), id, body as SkillInput));
  });
}

/** Delete one skill of either library; revisions, attachments and share links go with it. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    requireConfirm(incoming);
    deleteAdminSkill(actorOf(auth), id);
    return ok({ deleted: true });
  });
}
