import { okList, withAdmin } from '@/lib/api-helpers';
import { getUserById } from '@/lib/users';
import { listEvents } from '@/lib/billing/events';
import { billingGuard, readLimit, readParam } from '@/lib/billing/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The audit timeline, newest first: `?kind=&userId=&limit=&cursor=`. */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (incoming) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const page = listEvents({
        kind: readParam(url, 'kind'),
        userId: readParam(url, 'userId'),
        limit: readLimit(url, 50),
        cursor: readParam(url, 'cursor'),
      });
      const events = page.events.map((event) => ({
        ...event,
        username: event.userId ? (getUserById(event.userId)?.username ?? null) : null,
      }));
      return okList(events, page.nextCursor);
    }),
  );
}
