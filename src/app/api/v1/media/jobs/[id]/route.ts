import { ok } from '@/lib/api-helpers';
import { readJobFor } from '@/lib/media/gateway';
import { describeJob } from '@/lib/media/view';
import { withMediaCaller } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JobRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Read a video job the caller owns (spec §7.2). A due job is nudged along in the background;
 * the answer is the current row and never waits for an upstream round trip.
 *
 * A job that does not exist and one that belongs to somebody else are the same `404`
 * (`not_found`): the endpoint must not tell a caller which ids exist.
 *
 * @returns `200 {data: {job}}`; the job carries its `asset` once it has succeeded.
 */
export async function GET(request: Request, context: JobRouteContext): Promise<Response> {
  return withMediaCaller(request, 'jobs.read', async (caller) => {
    const { id } = await context.params;
    const { job, asset } = readJobFor(caller, id);
    return ok({ job: describeJob(job, { forAdmin: false, asset }) });
  }, { allowPass: true });
}
