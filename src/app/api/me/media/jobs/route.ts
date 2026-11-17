import { okList } from '@/lib/api-helpers';
import { listJobs } from '@/lib/media/jobs/repository';
import { JOB_STATUSES } from '@/lib/media/types';
import {
  describeJobFor,
  readPageCursor,
  readPageLimit,
  readQueryChoice,
  withMediaMember,
} from '@/app/api/admin/capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The caller's own video jobs, newest first - always scoped to the signed-in account, an
 * administrator included (the site-wide view is `/api/admin/capability-jobs`). A member sees
 * their own prompt text, which the admin view deliberately never carries.
 *
 * Query: `status`, `limit` (default 50, at most 200) and `cursor`.
 *
 * @returns `200 {data: JobDto[], nextCursor}`, each job with its `asset` once it succeeded;
 *   `401` for no session; `400` for an unknown status, a bad `limit` or a foreign cursor.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const page = listJobs({
      userId: auth.user.id,
      status: readQueryChoice(params, 'status', JOB_STATUSES),
      limit: readPageLimit(params),
      cursor: readPageCursor(params),
    });
    return okList(
      page.rows.map((row) => describeJobFor(row, false)),
      page.nextCursor,
    );
  });
}
