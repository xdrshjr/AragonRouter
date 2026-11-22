import { ok } from '@/lib/api-helpers';
import { ingestAsset } from '@/lib/media/gateway';
import { describeAsset } from '@/lib/media/view';
import { readMediaBody, withMediaCaller } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INGEST_PATH = '/api/v1/media/ingest';

/**
 * Save a search result into the caller's own assets (spec §5.8.3).
 *
 * Not a general downloader: the source host must belong to an enabled search upstream, and
 * `downloadLocation`, which makes the gateway send that upstream's key, must be the
 * upstream's own origin. Anything else is a `400` before a credential is touched.
 *
 * @returns `201 {data: {asset}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaCaller(request, 'ingest', async (caller) => {
    const body = await readMediaBody(request);
    const asset = await ingestAsset({ caller, body, path: INGEST_PATH, signal: request.signal });
    return ok({ asset: describeAsset(asset) }, 201);
  }, { allowPass: true });
}
