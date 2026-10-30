import { fail, ok, withAuth } from '@/lib/api-helpers';
import { getSessionById, revokeSession } from '@/lib/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-ME-API `DELETE /api/me/sessions/[id]`: sign one of the caller's own devices out.
 *
 * Runs behind `withAuth`, so a guest gets `401 {error:{message:"unauthorized"}}`.
 *
 * **Ownership.** The row is looked up by id and its `user_id` must equal the
 * authenticated account. A session that belongs to somebody else and a session that
 * does not exist are answered with the *same* `404 {error:{message:"session not found"}}`,
 * so this endpoint cannot be used to enumerate other accounts' devices, and an admin
 * gets no wider reach here than a member (the instance-wide path is
 * `DELETE /api/admin/users/[id]/sessions/[sessionId]`).
 *
 * **Idempotent.** Revoking a row that is already revoked still answers
 * `200 {data:{ok:true}}` and keeps the original `revoked_at`: a console that retries
 * after a dropped response must not see a spurious 404. The only 404 left is a row
 * that disappeared between the lookup and the write.
 *
 * Deleting the *current* session is allowed on purpose: it is the documented way to
 * sign this device out, and the caller's cookie simply stops authenticating.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAuth(request, async (_incoming, actor) => {
    const { id } = await context.params;
    const session = getSessionById(id);
    if (!session || String(session.user_id) !== actor.user.id) {
      return fail('session not found', 404);
    }
    // Re-check the write: the row can be deleted between the lookup and here.
    if (!revokeSession(id, Date.now())) return fail('session not found', 404);
    return ok({ ok: true });
  });
}
