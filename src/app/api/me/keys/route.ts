import {
  fail,
  mapDomainError,
  ok,
  okList,
  parseJsonBody,
  withAuth,
} from '@/lib/api-helpers';
import { createApiKeyForActor, listApiKeysForActor, type KeyActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ME-KEYS-WIRE: self-service credentials.
 *
 * Everything here runs behind `withAuth` (C-GUARD), so a guest gets
 * `401 {error:{message:"unauthorized"}}` and a member is welcome - a member may hold
 * keys, it just may not administer the instance. Authorisation is *scoped by the
 * actor*, never by a body field: `listApiKeysForActor` / `createApiKeyForActor`
 * (C-OWNERSHIP) decide what the caller sees and owns, so a forgotten `if` in a handler
 * cannot widen the scope.
 */

/**
 * The C-OWNERSHIP actor a self-service route passes down (never taken from the body).
 *
 * C-ME-KEYS-WIRE: this surface is *personal* - every caller, admins included, manages
 * exactly the keys it owns. `listApiKeysForActor` deliberately widens an `admin` actor
 * to the whole instance (C-OWNERSHIP, which is what `GET /api/admin/keys` publishes),
 * so the scope handed down here is the plain key-holder one. Passing
 * `context.user.role` through would make `GET /api/me/keys` answer with every key of
 * the instance for an administrator, contradicting C-ME-KEYS-WIRE ("仅当前用户的 key")
 * and the 404-everything-foreign rule of `DELETE /api/me/keys/[id]`.
 */
function actorOf(context: AuthContext): KeyActor {
  return { userId: context.user.id, role: 'member' };
}

/**
 * C-ME-KEYS-WIRE: the caller's own keys, newest first.
 *
 * An admin calling this endpoint sees only keys it owns as well: the instance-wide
 * listing lives on `GET /api/admin/keys`, and mixing the two would make the page show
 * keys the caller cannot attribute to anybody.
 */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (_incoming, context) => {
    try {
      return okList(listApiKeysForActor(actorOf(context)));
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}

/**
 * C-ME-KEYS-WIRE: mint a key for the caller.
 *
 * The body is `{name}`. `ownerUserId` is *not* read from it: a self-service key always
 * belongs to the authenticated account (an admin gets its own key here too - a
 * system-level key is created on `POST /api/admin/keys` with `{ownerUserId: null}`).
 *
 * @returns `201 {data: ApiKeyCreated}`; the plaintext `key` appears in this response
 *   only, the database stores a SHA-256 hash (C5).
 */
export async function POST(request: Request): Promise<Response> {
  return withAuth(request, async (incoming, context) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    const actor = actorOf(context);
    try {
      const created = createApiKeyForActor(parsed.body.name, actor, newId(), {
        ownerUserId: actor.userId,
      });
      return ok({ ...created.public, key: created.key }, 201);
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}
