import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import { setAdminSkillState, type SkillActor } from '@/lib/agent/skills/service';
import { SKILL_STATUSES, type SkillStatus } from '@/lib/agent/skills/types';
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

function readState(value: unknown): SkillStatus {
  if (typeof value === 'string' && (SKILL_STATUSES as readonly string[]).includes(value)) {
    return value as SkillStatus;
  }
  throw new SkillError('SKILL_VALIDATION', `state must be one of ${SKILL_STATUSES.join(', ')}`, {
    field: 'state',
  });
}

/** The note is optional and only ever lands in `skill_events` / the revision row. */
function readNote(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new SkillError('SKILL_VALIDATION', 'note must be text', { field: 'note' });
  }
  return value;
}

/** Publish, unpublish or archive one skill; an impossible transition is a 409 from the service. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const state = readState(body.state);
    return ok(setAdminSkillState(actorOf(auth), id, state, readNote(body.note)));
  });
}
