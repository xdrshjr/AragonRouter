import { fail, mapDomainError, ok, okList, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { createApiKeyForActor, listApiKeysForActor, type KeyActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C5 / C-OWNERSHIP: the admin key surface.
 *
 * The guard already restricts every method to an active admin (C-GUARD: guest 401,
 * member 403), and the store is addressed *by actor* rather than globally: an admin's
 * scope is "every key", so the responses are the same as before while the scope lives
 * in one place (`listApiKeysForActor` / `createApiKeyForActor`) instead of in the
 * handler. Existing consumers (`KeysPanel`, the route tests) keep working because the
 * shape only gained the `ownerUserId` / `ownerUsername` fields.
 */

/** The C-OWNERSHIP actor handed to the store; never taken from the request body. */
function actorOf(context: AuthContext): KeyActor {
  return { userId: context.user.id, role: context.user.role };
}

/**
 * Optional `ownerUserId` for a key an admin creates on behalf of somebody.
 *
 * Three cases, all decided here so the store receives a validated value:
 *  - absent          -> `undefined` = a system-level key (`owner_user_id IS NULL`), which
 *                      is exactly what `POST /api/admin/keys {name}` created before
 *                      C-OWNERSHIP, so old clients and tests are unaffected;
 *  - `null`          -> explicitly a system-level key;
 *  - a string        -> an account id; `createApiKeyForActor` refuses an id no account
 *                      holds (400) instead of writing a permanent orphan.
 *
 * @returns `{ok:false}` for a value that is neither null nor a string.
 */
function readOwnerOption(
  value: unknown,
): { ok: true; value: string | null | undefined } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value };
  if (typeof value !== 'string') return { ok: false };
  return { ok: true, value };
}

/** C5: every key of the instance (never includes the plaintext key or its hash). */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (_incoming, context) => {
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
 * C5: create a key. The plaintext `key` is returned exactly once, in this response only
 * - the database stores nothing but a SHA-256 hash.
 *
 * The status stays `200` (not 201) on purpose: it is the documented answer of this
 * endpoint since C5, and `scripts/test-api.ps1` plus the console client assert it.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming, context) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);

    const owner = readOwnerOption(parsed.body.ownerUserId);
    if (!owner.ok) return fail('ownerUserId must be a non-empty string or null', 400);

    try {
      const created = createApiKeyForActor(parsed.body.name, actorOf(context), newId(), {
        ownerUserId: owner.value,
      });
      return ok({ ...created.public, key: created.key });
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}
