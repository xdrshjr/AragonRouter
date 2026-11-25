import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import { adoptOffer, rejectOffer, type SkillActor } from '@/lib/agent/skills/service';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

type OfferAction = 'adopt' | 'reject';

/** `withSkillAdmin` has already proven an active administrator, so the actor is never a member. */
function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: true };
}

function readAction(value: unknown): OfferAction {
  if (value === 'adopt' || value === 'reject') return value;
  throw new SkillError('SKILL_VALIDATION', 'action must be adopt or reject', { field: 'action' });
}

/** The reason is free text: adoption records it, rejection needs it (the service enforces that). */
function readReason(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new SkillError('SKILL_VALIDATION', 'reason must be text', { field: 'reason' });
  }
  return value;
}

/** Adopt copies the offer into the platform library; reject only changes the offer's state. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const action = readAction(body.action);
    const reason = readReason(body.reason);
    const actor = actorOf(auth);
    // One envelope for both actions: `skillId` only exists when a copy was created.
    if (action === 'adopt') return ok(adoptOffer(actor, id, reason));
    return ok({ offer: rejectOffer(actor, id, reason) });
  });
}
