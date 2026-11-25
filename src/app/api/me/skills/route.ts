import { jsonResponse, ok } from '@/lib/api-helpers';
import { skillValidationError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillMember } from '@/lib/agent/skills/http';
import { createMemberSkill, listMemberSkills, type SkillActor } from '@/lib/agent/skills/service';
import {
  SKILL_SHARE_STATES,
  SKILL_STATUSES,
  type SkillInput,
  type SkillShareState,
  type SkillStatus,
} from '@/lib/agent/skills/types';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A member's library is private: no client, proxy or CDN may keep a copy. */
const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

function readStatus(params: URLSearchParams): SkillStatus | undefined {
  const raw = params.get('status');
  if (raw === null || raw === '') return undefined;
  if ((SKILL_STATUSES as readonly string[]).includes(raw)) return raw as SkillStatus;
  throw skillValidationError('status', `status must be one of ${SKILL_STATUSES.join(', ')}`);
}

function readShare(params: URLSearchParams): SkillShareState | undefined {
  const raw = params.get('share');
  if (raw === null || raw === '') return undefined;
  if ((SKILL_SHARE_STATES as readonly string[]).includes(raw)) return raw as SkillShareState;
  throw skillValidationError('share', `share must be one of ${SKILL_SHARE_STATES.join(', ')}`);
}

function readEnabled(params: URLSearchParams): boolean | undefined {
  const raw = params.get('enabled');
  if (raw === null || raw === '') return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw skillValidationError('enabled', 'enabled must be true or false');
}

function readLimit(params: URLSearchParams): number | undefined {
  const raw = params.get('limit');
  if (raw === null || raw === '') return undefined;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw skillValidationError('limit', 'limit must be an integer between 1 and 100');
  }
  return limit;
}

/**
 * One page of the caller's own skills (no bodies), with the per-user cap so the console can
 * show "37 of 100" without a second call.
 */
export async function GET(request: Request): Promise<Response> {
  return withSkillMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const result = listMemberSkills(actorOf(auth), {
      status: readStatus(params),
      enabled: readEnabled(params),
      share: readShare(params),
      q: params.get('q')?.trim() || undefined,
      limit: readLimit(params),
      cursor: params.get('cursor'),
    });
    // `nextCursor` and `cap` are siblings of `data`, so this is not the plain `ok()` envelope.
    return jsonResponse(
      { data: result.rows, nextCursor: result.nextCursor, cap: result.cap },
      200,
      NO_STORE,
    );
  });
}

/**
 * Create a skill by hand (always a `draft`).
 *
 * The parsed body is handed over as a `SkillInput`: `validateSkillInput` is the boundary and
 * reads every field defensively, so no second copy of the field rules lives here.
 */
export async function POST(request: Request): Promise<Response> {
  return withSkillMember(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    return ok(createMemberSkill(actorOf(auth), body as SkillInput), 201, NO_STORE);
  });
}
