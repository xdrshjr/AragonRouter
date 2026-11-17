import { jsonResponse } from '@/lib/api-helpers';
import { listAllAssets } from '@/lib/media/assets/repository';
import { describeAdminAsset, describeAssetUsage } from '@/lib/media/view';
import {
  ASSET_KINDS,
  readPageCursor,
  readPageLimit,
  readQueryChoice,
  readQueryText,
  withMediaAdmin,
} from '../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Every account's live assets for the admin library, newest first, plus what the library
 * holds in total and who holds most of it.
 *
 * Query: `userId`, `kind` (`image | video | audio`), `limit` (default 50, at most 200) and
 * `cursor`. Soft-deleted and expired assets are not listed.
 *
 * @returns `200 {data: AssetAdminDto[], nextCursor, usage: {totalBytes, topUsers}}` with at
 *   most ten `topUsers`, largest first; `400` for an unknown kind, a bad `limit` or a cursor
 *   not issued here.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, (incoming) => {
    const params = new URL(incoming.url).searchParams;
    const page = listAllAssets({
      userId: readQueryText(params, 'userId'),
      kind: readQueryChoice(params, 'kind', ASSET_KINDS),
      limit: readPageLimit(params),
      cursor: readPageCursor(params),
    });
    return jsonResponse({
      data: page.rows.map(describeAdminAsset),
      nextCursor: page.nextCursor,
      usage: describeAssetUsage(),
    });
  });
}
