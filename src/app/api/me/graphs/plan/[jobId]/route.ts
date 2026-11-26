import { ok } from '@/lib/api-helpers';
import { withGraphMember } from '@/lib/agent/graph/api';
import { getJob } from '@/lib/agent/graph/plan-jobs';
import { graphNotFound } from '@/lib/agent/graph/errors';
import { toPlanJobDto } from '@/lib/agent/graph/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE: Record<string, string> = { 'cache-control': 'no-store' };

interface Params {
  params: Promise<{ jobId: string }>;
}

/** Poll one planning job: `{status, draft?, errorCode?}` (spec GW §2.8). */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { jobId } = await params;
  return withGraphMember(request, (incoming, auth) => {
    const job = getJob(auth.user.id, jobId);
    if (!job) throw graphNotFound('plan job');
    return ok(toPlanJobDto(job), 200, NO_STORE);
  });
}
