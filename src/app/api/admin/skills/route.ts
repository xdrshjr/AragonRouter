import { ok, okList } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { readSkillBody, withSkillAdmin } from '@/lib/agent/skills/http';
import {
  createAdminSkill,
  listAdminSkills,
  type AdminListOptions,
  type SkillActor,
} from '@/lib/agent/skills/service';
import {
  SKILL_SHARE_STATES,
  SKILL_SCOPES,
  SKILL_STATUSES,
  type SkillInput,
} from '@/lib/agent/skills/types';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `withSkillAdmin` has already proven an active administrator, so the actor is never a member. */
function actorOf(auth: AuthContext): SkillActor {
  return { userId: auth.user.id, isAdmin: true };
}

/** `undefined` for an absent value; a `SkillError` for anything outside `allowed`. */
function readChoice<T extends string>(
  params: URLSearchParams,
  name: string,
  allowed: readonly T[],
): T | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return undefined;
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  throw new SkillError('SKILL_VALIDATION', `${name} must be one of ${allowed.join(', ')}`, { field: name });
}

function readEnabled(params: URLSearchParams): boolean | undefined {
  const raw = params.get('enabled');
  if (raw === null || raw === '') return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new SkillError('SKILL_VALIDATION', 'enabled must be true or false', { field: 'enabled' });
}

function readLimit(params: URLSearchParams): number | undefined {
  const raw = params.get('limit');
  if (raw === null || raw === '') return undefined;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new SkillError('SKILL_VALIDATION', 'limit must be an integer between 1 and 100', { field: 'limit' });
  }
  return limit;
}

/** Every skill of either library, newest first; without `scope` the platform library is listed. */
export async function GET(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming, auth) => {
    const params = new URL(request.url).searchParams;
    const options: AdminListOptions = {
      scope: readChoice(params, 'scope', SKILL_SCOPES),
      owner: params.get('owner'),
      status: readChoice(params, 'status', SKILL_STATUSES),
      enabled: readEnabled(params),
      share: readChoice(params, 'share', SKILL_SHARE_STATES),
      q: params.get('search') ?? undefined,
      limit: readLimit(params),
      cursor: params.get('cursor'),
    };
    const result = listAdminSkills(actorOf(auth), options);
    return okList(result.rows, result.nextCursor);
  });
}

/** Create a platform skill; the body is the same `SkillInput` the member surface takes. */
export async function POST(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming, auth) => {
    const body = await readSkillBody(incoming);
    const detail = createAdminSkill(actorOf(auth), body as SkillInput);
    return ok(detail, 201);
  });
}
