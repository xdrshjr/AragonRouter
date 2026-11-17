import { ok } from '@/lib/api-helpers';
import { CANCEL_NOTICE, assetOfJob, cancelJob } from '@/lib/media/gateway';
import { describeJob } from '@/lib/media/view';
import { withMediaCaller } from '../../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JobCancelContext {
  params: Promise<{ id: string }>;
}

/**
 * Cancel a live video job the caller owns (spec §5.7.B).
 *
 * The upstream has no cancel call, so the task keeps running and stays billed; the answer
 * says so in `upstreamStillRunning` and `notice`, and the quota is not refunded. `202`
 * rather than `200` because the stop is local only.
 *
 * @returns `202 {data: {job, upstreamStillRunning, notice}}`; `409 job_already_finished`
 *   for a finished job; `404` for an unknown job or somebody else's.
 */
export async function POST(request: Request, context: JobCancelContext): Promise<Response> {
  return withMediaCaller(request, 'jobs.cancel', async (caller) => {
    const { id } = await context.params;
    const cancelled = cancelJob(caller, id);
    const job = describeJob(cancelled, { forAdmin: false, asset: assetOfJob(cancelled) });
    return ok({ job, upstreamStillRunning: true, notice: CANCEL_NOTICE }, 202);
  });
}
