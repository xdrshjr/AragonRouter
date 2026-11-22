import { ok } from '@/lib/api-helpers';
import { submitVideo } from '@/lib/media/gateway';
import { describeJob } from '@/lib/media/view';
import { readMediaBody, withMediaCaller } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VIDEO_GENERATION_PATH = '/api/v1/media/videos/generations';

/**
 * Submit a video generation (spec §5.7.B). Generation takes minutes, so the answer is the
 * queued job, to be read with `GET /api/v1/media/jobs/{id}`.
 *
 * A submission whose outcome the upstream left unknown is also a `202`: the job comes back
 * already `failed` with `submission_unknown`, because the request itself was accepted.
 *
 * @returns `202 {data: {job}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaCaller(request, 'videos.generations', async (caller) => {
    const body = await readMediaBody(request);
    const job = await submitVideo({
      caller,
      body,
      path: VIDEO_GENERATION_PATH,
      signal: request.signal,
    });
    return ok({ job: describeJob(job, { forAdmin: false, asset: null }) }, 202);
  }, { allowPass: true });
}
