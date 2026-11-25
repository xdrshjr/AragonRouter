import { ok } from '@/lib/api-helpers';
import { SkillError, skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, readSkillBool, withSkillMember } from '@/lib/agent/skills/http';
import { clearMemberSkillFlag } from '@/lib/agent/skills/lifecycle';
import {
  offerMemberSkill,
  pinMemberSkill,
  setMemberSkillState,
  toggleMemberSkill,
  type SkillActor,
} from '@/lib/agent/skills/service';
import { SKILL_STATUSES, type SkillStatus } from '@/lib/agent/skills/types';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every answer here rewrites the member's row: never cacheable. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

/**
 * The five verbs one POST can carry; exactly one of them per request.
 *
 * `reviewCleared` is the manual exit of the review flag (spec E R-03): without it a skill marked
 * `outdated` could never be pinned again, because the conflict text asks for an action the
 * surface did not have.
 */
const KEYS = ['state', 'share', 'enabled', 'pinned', 'reviewCleared'] as const;

interface Params {
  params: Promise<{ id: string }>;
}

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

function readStatus(value: unknown): SkillStatus {
  if (typeof value === 'string' && (SKILL_STATUSES as readonly string[]).includes(value)) {
    return value as SkillStatus;
  }
  throw skillValidationError('state', `state must be one of ${SKILL_STATUSES.join(', ')}`);
}

function readNote(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw skillValidationError('note', 'note must be a string');
  return value;
}

/**
 * `{ state }`, `{ share: 'offered' }`, `{ enabled }` or `{ pinned }`.
 *
 * One route instead of four, because they all mean "change one switch of this row"; sending
 * two keys at once is refused rather than resolved in some arbitrary order.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const present = KEYS.filter((key) => body[key] !== undefined);
    if (present.length !== 1) {
      throw new SkillError('SKILL_VALIDATION', 'send exactly one of state, share, enabled, pinned or reviewCleared', {
        field: 'state',
      });
    }
    const actor = actorOf(auth);
    const key = present[0];
    if (key === 'state') {
      return ok(setMemberSkillState(actor, id, readStatus(body.state), readNote(body.note)), 200, NO_STORE);
    }
    if (key === 'share') {
      if (body.share !== 'offered') {
        throw skillValidationError('share', 'share must be offered (an administrator adopts it)');
      }
      return ok(offerMemberSkill(actor, id), 200, NO_STORE);
    }
    if (key === 'enabled') {
      return ok(toggleMemberSkill(actor, id, readSkillBool(body.enabled, 'enabled')), 200, NO_STORE);
    }
    if (key === 'reviewCleared') {
      // Idempotent on purpose: "I looked at it" is satisfied whether or not the flag was set.
      readSkillBool(body.reviewCleared, 'reviewCleared');
      return ok(clearMemberSkillFlag(actor, id), 200, NO_STORE);
    }
    return ok(pinMemberSkill(actor, id, readSkillBool(body.pinned, 'pinned')), 200, NO_STORE);
  });
}
