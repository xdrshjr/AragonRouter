import { okList, withAuth } from '@/lib/api-helpers';
import { listUserSessions } from '@/lib/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ME-API `GET /api/me/sessions`: the caller's own signed-in devices.
 *
 * Runs behind `withAuth`, so a guest gets `401 {error:{message:"unauthorized"}}` and
 * `200 {data: UserSessionPublic[]}` otherwise.
 *
 * The list is derived from the session's own user id - there is no query parameter
 * that could ask for somebody else's devices - and it contains only *live* rows
 * (`listUserSessions` drops revoked and expired sessions, which cannot be signed out
 * anyway). Exactly one entry carries `current: true`: the session that made this
 * request, which the console uses to label "this device".
 */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (_incoming, context) => {
    const sessions = listUserSessions(context.user.id, {
      currentSessionId: context.session.id,
    });
    return okList(sessions);
  });
}
