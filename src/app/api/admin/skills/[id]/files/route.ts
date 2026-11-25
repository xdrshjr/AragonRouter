import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import {
  getAdminSkill,
  putSkillFile,
  removeSkillFile,
  type SkillActor,
} from '@/lib/agent/skills/service';
import type { IncomingSkillFile } from '@/lib/agent/skills/validate';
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

function readPath(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new SkillError('SKILL_VALIDATION', 'path is required', { field: 'path' });
  }
  return value.trim();
}

function readContent(value: unknown): string {
  if (typeof value !== 'string') {
    throw new SkillError('SKILL_VALIDATION', 'content must be text', { field: 'content' });
  }
  return value;
}

/**
 * The attachment store is keyed by owner first, so the row has to be read before writing:
 * `ownerUserId === null` means the platform library, a user id means that member's library.
 */
function ownerOf(actor: SkillActor, id: string): string | null {
  return getAdminSkill(actor, id).ownerUserId;
}

/** Upsert one attachment; the whole index comes back because the UI renders the set. */
export async function PUT(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const file: IncomingSkillFile = { path: readPath(body.path), content: readContent(body.content) };
    const actor = actorOf(auth);
    return ok(putSkillFile(actor, ownerOf(actor, id), id, file));
  });
}

/** Remove one attachment by its `path`; an unknown path is a 404 from the service. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const path = readPath(new URL(incoming.url).searchParams.get('path'));
    const actor = actorOf(auth);
    return ok(removeSkillFile(actor, ownerOf(actor, id), id, path));
  });
}
