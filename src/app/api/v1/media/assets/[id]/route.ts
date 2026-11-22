import { mediaFail } from '@/lib/api-helpers';
import { canReadAsset, deleteAssetFor, getLiveAsset } from '@/lib/media/assets/repository';
import { serveAsset } from '@/lib/media/assets/serve';
import { withMediaCaller } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AssetRouteContext {
  params: Promise<{ id: string }>;
}

/** One answer for an unknown asset, somebody else's, a deleted one and an expired one. */
function assetNotFound(): Response {
  return mediaFail('not_found', 'not found', 404);
}

/**
 * Read an asset's bytes with an `ar-` key or the console session cookie (`<img>`, `<video>`
 * and `<audio>` cannot send a header, spec §5.2). `Range`, `ETag` and `If-None-Match` are
 * honoured by `serveAsset`.
 *
 * Visibility is the single ownership rule: an owned asset is its account's (or an
 * administrator's), an unowned one belongs to the system key that produced it. Everybody
 * else gets the same `404` as for an id that does not exist, so the route is no existence
 * oracle. A deleted or expired asset is gone for its owner too: the grace period of the
 * purge is a recovery window for administrators, not a way to keep reading.
 *
 * @returns `200` / `206` / `304` / `416` from `serveAsset`; `404 not_found` otherwise.
 */
export async function GET(request: Request, context: AssetRouteContext): Promise<Response> {
  return withMediaCaller(request, 'assets.read', async (caller) => {
    const { id } = await context.params;
    const row = getLiveAsset(id);
    if (!row || !canReadAsset(caller, row)) return assetNotFound();
    return serveAsset(request, row);
  }, { allowPass: true });
}

/**
 * Delete an asset the caller owns and free its file at once, unless another asset of the same
 * content still needs it. Idempotent: deleting twice is `204` both times. Somebody else's
 * asset and an unknown id are both `404`, never a `204` that did nothing (lesson L-6).
 *
 * @returns `204` with no body, or `404 not_found`.
 */
export async function DELETE(request: Request, context: AssetRouteContext): Promise<Response> {
  return withMediaCaller(request, 'assets.delete', async (caller) => {
    const { id } = await context.params;
    const outcome = await deleteAssetFor(caller, id);
    if (outcome === 'not_found') return assetNotFound();
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
