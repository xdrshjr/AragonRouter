import { ok, okList } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import {
  adminRevisions,
  restoreAdminRevision,
  type SkillActor,
} from '@/lib/agent/skills/service';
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

function readRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new SkillError('SKILL_VALIDATION', 'revision must be a positive integer', {
      field: 'revision',
    });
  }
  return value;
}

/** The recent revisions of one skill, newest first (at most ten are kept). */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, (_incoming, _auth) => okList(adminRevisions(id)));
}

/** Roll the visible text back to one revision; the counter moves forward, it never rewinds. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    return ok(restoreAdminRevision(actorOf(auth), id, readRevision(body.revision)));
  });
}
