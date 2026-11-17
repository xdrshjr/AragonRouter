import { deleteAssetNow, getAsset } from '@/lib/media/assets/repository';
import { MediaAssetNotFoundError } from '@/lib/media/errors';
import { noContent } from '../../airports/_shared';
import { withMediaAdmin } from '../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AssetRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Delete any account's asset and free its file at once, unless another asset of the same
 * content still needs it. Idempotent for an asset that exists: deleting it twice is `204`
 * both times.
 *
 * @returns `204` (no body); `404 not_found` for an unknown id.
 */
export async function DELETE(request: Request, context: AssetRouteContext): Promise<Response> {
  return withMediaAdmin(request, async () => {
    const { id } = await context.params;
    const row = getAsset(id);
    if (!row) throw new MediaAssetNotFoundError();
    await deleteAssetNow(row);
    return noContent();
  });
}
