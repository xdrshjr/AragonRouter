import { okList } from '@/lib/api-helpers';
import { listAssetsForUser } from '@/lib/media/assets/repository';
import { describeAsset } from '@/lib/media/view';
import {
  ASSET_KINDS,
  readPageCursor,
  readPageLimit,
  readQueryChoice,
  withMediaMember,
} from '@/app/api/admin/capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The caller's own live assets ("my library"), newest first - always scoped to the signed-in
 * account, an administrator included. Soft-deleted and expired assets are not listed.
 *
 * Query: `kind` (`image | video | audio`), `limit` (default 50, at most 200) and `cursor`.
 *
 * @returns `200 {data: AssetDto[], nextCursor}`; `401` for no session; `400` for an unknown
 *   kind, a bad `limit` or a cursor not issued here.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaMember(request, (incoming, auth) => {
    const params = new URL(incoming.url).searchParams;
    const page = listAssetsForUser({
      userId: auth.user.id,
      kind: readQueryChoice(params, 'kind', ASSET_KINDS),
      limit: readPageLimit(params),
      cursor: readPageCursor(params),
    });
    return okList(page.rows.map(describeAsset), page.nextCursor);
  });
}
