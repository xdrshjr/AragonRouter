import { fail, mapDomainError, ok, withAdmin } from '@/lib/api-helpers';
import { getApiKeyForActor, revokeApiKeyForActor, type KeyActor } from '@/lib/apikeys';
import type { AuthContext } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C5 / C-OWNERSHIP: one key, addressed through the actor scope.
 *
 * An admin's scope is every key, so both methods behave exactly as before; routing them
 * through the actor helpers keeps a single visibility rule for the self-service surface
 * (`/api/me/keys`) and this one.
 */

function actorOf(context: AuthContext): KeyActor {
  return { userId: context.user.id, role: context.user.role };
}

/** C5: single key lookup (never includes the plaintext key or its hash). */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (_incoming, authContext) => {
    const { id } = await context.params;
    try {
      const key = getApiKeyForActor(id, actorOf(authContext));
      if (!key) return fail('api key not found', 404);
      return ok(key);
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      throw error;
    }
  });
}

/** C5: soft revoke - the row is kept and `revokedAt` is stamped. `{data:{id}}` as before. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (_incoming, authContext) => {
    const { id } = await context.params;
    let revoked = false;
    try {
      revoked = revokeApiKeyForActor(id, actorOf(authContext));
    } catch (error) {
      const mapped = mapDomainError(error);
      if (mapped) return mapped;
      const reason = error instanceof Error ? error.name : 'unknown';
      console.error('[admin] unable to revoke api key:', reason);
      return fail('unable to revoke the api key', 500);
    }
    if (!revoked) return fail('api key not found', 404);
    return ok({ id });
  });
}
