import { okList } from '@/lib/api-helpers';
import { listJobs } from '@/lib/media/jobs/repository';
import { CAPABILITY_IDS, JOB_STATUSES } from '@/lib/media/types';
import {
  describeJobFor,
  readPageCursor,
  readPageLimit,
  readQueryChoice,
  readQueryText,
  withMediaAdmin,
} from '../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Every account's media jobs, newest first. The admin view says who, which model and where it
 * broke, never what a member wrote: `params` carries `promptChars` (the length) and no
 * `prompt` (spec 5.14, RV-24).
 *
 * Query: `status`, `capabilityId`, `userId`, `limit` (default 50, at most 200) and `cursor`.
 *
 * @returns `200 {data: JobDto[], nextCursor}`, each job with its `asset` once it succeeded;
 *   `400` for an unknown status or capability, a bad `limit` or a cursor not issued here.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const page = listJobs({
      status: readQueryChoice(params, 'status', JOB_STATUSES),
      capabilityId: readQueryChoice(params, 'capabilityId', CAPABILITY_IDS),
      userId: readQueryText(params, 'userId'),
      limit: readPageLimit(params),
      cursor: readPageCursor(params),
    });
    return okList(
      page.rows.map((row) => describeJobFor(row, true)),
      page.nextCursor,
    );
  });
}
