import { ok } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, readSkillBool, withSkillAdmin } from '@/lib/agent/skills/http';
import { clearAdminSkillFlag } from '@/lib/agent/skills/lifecycle';
import {
  pinAdminSkill,
  setAdminSkillState,
  toggleAdminSkill,
  type SkillActor,
} from '@/lib/agent/skills/service';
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

/**
 * The four verbs one POST can carry here; exactly one of them per request.
 *
 * `reviewCleared` is the manual exit of the review flag (spec E R-03), the same verb the member
 * route accepts - without it a flagged skill could never be pinned again.
 */
const KEYS = ['state', 'enabled', 'pinned', 'reviewCleared'] as const;

/**
 * Publish, unpublish, archive, enable/disable or pin one skill.
 *
 * The client has always sent `{ enabled }` and `{ pinned }` to this route
 * (`setAdminSkillEnabled` / `setAdminSkillPinned`); until this branch existed every one of those
 * calls answered 400 `state must be one of draft, published, archived`, so the console's row
 * switch and its bulk enable/disable were 100% broken (spec R2 R2-17). The semantics are copied
 * from the member route: send exactly one key, and an impossible transition stays a 409.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const present = KEYS.filter((key) => body[key] !== undefined);
    if (present.length !== 1) {
      throw new SkillError(
        'SKILL_VALIDATION',
        'send exactly one of state, enabled, pinned or reviewCleared',
        { field: 'state' },
      );
    }
    const actor = actorOf(auth);
    const key = present[0];
    if (key === 'state') {
      return ok(setAdminSkillState(actor, id, readState(body.state), readNote(body.note)));
    }
    if (key === 'enabled') {
      return ok(toggleAdminSkill(actor, id, readSkillBool(body.enabled, 'enabled')));
    }
    if (key === 'reviewCleared') {
      readSkillBool(body.reviewCleared, 'reviewCleared');
      return ok(clearAdminSkillFlag(actor, id));
    }
    return ok(pinAdminSkill(actor, id, readSkillBool(body.pinned, 'pinned')));
  });
}
