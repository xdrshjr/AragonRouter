import { fail, mapDomainError, ok, okList, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { USER_TIERS, isUserTier, type UserTier } from '@/lib/types';
import { createUser, listUsers } from '@/lib/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Query parameters of `GET /api/admin/users` (C-USERS-WIRE).
 *
 * A request whose URL cannot be parsed simply has no filters: the guard already
 * ran, and the unfiltered first page is a truthful answer for "no filter given".
 */
function readQuery(request: Request): URLSearchParams {
  try {
    return new URL(request.url).searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** The one message every rejected `tier` gets, so the console can show it verbatim. */
const TIER_MESSAGE = `tier must be one of ${USER_TIERS.join(', ')}`;

/**
 * Read the optional `tier` of a create request (C-USERS-TIER-WIRE).
 *
 * `undefined` (field not sent) means "use the store default", which is `basic`. Any
 * *present* value must be one of {@link USER_TIERS}: `null` is refused rather than
 * silently read as "default", because a client that explicitly sends `null` is asking
 * for a plan the contract does not define, and answering `basic` would hide that bug.
 *
 * @returns `{ok:true, value}` (value `undefined` = not sent) or `{ok:false}` for a 400.
 */
function readTierField(
  value: unknown,
): { ok: true; value: UserTier | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (!isUserTier(value)) return { ok: false };
  return { ok: true, value };
}

/**
 * C-USERS-WIRE: keyset-paginated user list.
 *
 * `{data, nextCursor}` is returned verbatim from `listUsers`, which already clamps
 * `limit` to `MAX_USER_LIMIT` (100), escapes the `search` term and rejects an unknown
 * `role`/`status`/`tier` with `UserValidationError` - mapped to 400 below so the console
 * never renders a page that silently is not the one that was asked for.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const params = readQuery(request);
    try {
      const page = listUsers({
        limit: params.get('limit'),
        cursor: params.get('cursor'),
        search: params.get('search'),
        role: params.get('role'),
        status: params.get('status'),
        // C-TIER: `?tier=` is additive; an empty value means "every tier".
        tier: params.get('tier'),
      });
      // `nextCursor` is part of the contract, so it is sent even when it is null.
      return okList(page.data, page.nextCursor);
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}

/**
 * C-USERS-WIRE: create an account.
 *
 * Answers 201 with the `UserPublic` DTO, which since C-TIER always carries `tier`
 * (default `basic`, including every account created by `/api/auth/register`).
 *
 * A duplicate username, a weak password, a malformed username, an unknown role or an
 * unknown tier are all 400 and leave the table untouched (validation happens before the
 * INSERT inside `createUser`).
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);

    const tier = readTierField(parsed.body.tier);
    if (!tier.ok) return fail(TIER_MESSAGE, 400);

    try {
      const created = createUser({
        username: parsed.body.username,
        password: parsed.body.password,
        role: parsed.body.role,
        displayName: parsed.body.displayName,
        tier: tier.value,
      });
      return ok(created, 201);
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}
