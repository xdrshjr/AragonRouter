import { ok } from '@/lib/api-helpers';
import { generateImages } from '@/lib/media/gateway';
import { describeAsset } from '@/lib/media/view';
import { readMediaBody, withMediaCaller } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const IMAGE_GENERATION_PATH = '/api/v1/media/images/generations';

/**
 * Generate one to four images synchronously (spec §5.7.A).
 *
 * A batch may succeed in part, and that is still a `200`: `failed` counts the images that
 * did not come back and `errors` says why. Only when no image succeeded does the first
 * failure become the HTTP error. The upstream's name never appears in the answer.
 *
 * @returns `200 {data: {assets, failed, errors?, model, latencyMs}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaCaller(request, 'images.generations', async (caller) => {
    const body = await readMediaBody(request);
    const result = await generateImages({
      caller,
      body,
      path: IMAGE_GENERATION_PATH,
      signal: request.signal,
    });
    return ok({
      assets: result.assets.map(describeAsset),
      failed: result.failed,
      ...(result.errors.length > 0 ? { errors: result.errors } : {}),
      model: result.model,
      latencyMs: result.latencyMs,
    });
  }, { allowPass: true });
}
