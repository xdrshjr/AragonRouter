import { fail, mapDomainError, ok, withAuth } from '@/lib/api-helpers';
import { revokeApiKeyForActor, type KeyActor } from '@/lib/apikeys';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-ME-KEYS-WIRE `DELETE /api/me/keys/[id]`: revoke one of the caller's own keys.
 *
 * A key that belongs to somebody else and a key that does not exist are answered with
 * the *same* 404 (`revokeApiKeyForActor` returns `false` for both, C-OWNERSHIP), so the
 * endpoint cannot be used to enumerate other accounts' credentials. Revoking twice is
 * idempotent and keeps the original `revokedAt`.
 */

function actorOf(context: AuthContext): KeyActor {
  // C-ME-KEYS-WIRE: the self-service scope is "my keys", admins included. The real role
  // is intentionally not passed through - see the same note in `me/keys/route.ts`:
  // `revokeApiKeyForActor` lets an admin revoke anybody's key, which is correct on
  // `/api/admin/keys` but would turn this endpoint into "revoke any key by id" here.
  return { userId: context.user.id, role: 'member' };
}

/**
 * @returns `{data:{ok:true}}`; `404 {error:{message}}` for an unknown id or a key owned
 *   by another account.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAuth(request, async (_incoming, actorContext) => {
    const { id } = await context.params;
    let revoked = false;
    try {
      revoked = revokeApiKeyForActor(id, actorOf(actorContext));
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      const reason = error instanceof Error ? error.name : 'unknown';
      console.error('[me] unable to revoke the api key:', reason);
      return fail('unable to revoke the api key', 500);
    }
    if (!revoked) return fail('api key not found', 404);
    return ok({ ok: true });
  });
}
