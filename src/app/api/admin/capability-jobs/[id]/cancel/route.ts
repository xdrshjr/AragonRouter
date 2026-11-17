import { ok } from '@/lib/api-helpers';
import { CANCEL_NOTICE, cancelJob } from '@/lib/media/gateway';
import { adminCallerOf, describeJobFor, withMediaAdmin } from '../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface JobCancelContext {
  params: Promise<{ id: string }>;
}

/**
 * Cancel anybody's live job as an administrator, with the same semantics as the owner's own
 * cancel: the upstream has no cancel call, so its task keeps running and stays billed, the
 * gateway only stops waiting for it, and the quota is not refunded. `202` rather than `200`
 * because the stop is local only.
 *
 * @returns `202 {data: {job, upstreamStillRunning: true, notice}}` with the admin view of the
 *   job (no prompt); `409 job_already_finished` for a finished job; `404` for an unknown id.
 */
export async function POST(request: Request, context: JobCancelContext): Promise<Response> {
  return withMediaAdmin(request, async (_incoming, auth) => {
    const { id } = await context.params;
    const cancelled = cancelJob(adminCallerOf(auth), id);
    return ok(
      { job: describeJobFor(cancelled, true), upstreamStillRunning: true, notice: CANCEL_NOTICE },
      202,
    );
  });
}
