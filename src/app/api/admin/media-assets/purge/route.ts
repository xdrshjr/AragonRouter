import { ok } from '@/lib/api-helpers';
import { purgeExpiredAssets } from '@/lib/media/assets/purge';
import {
  readOptionalAdminBody,
  readOptionalBoolean,
  withMediaAdmin,
} from '../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Run one retention pass now: soft-delete the assets past their expiry, remove the rows that
 * stayed soft-deleted longer than the grace period and unlink the files nothing references
 * any more. The hourly scheduler does the same on its own.
 *
 * Body (optional): `{dryRun?: boolean}`. With `dryRun` nothing is written or deleted and the
 * counters say what a real run would do to rows that are already soft-deleted.
 *
 * @returns `200 {data: {softDeleted, rowsRemoved, filesRemoved, bytesFreed}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaAdmin(request, async (incoming) => {
    const body = await readOptionalAdminBody(incoming);
    const dryRun = readOptionalBoolean(body, 'dryRun') ?? false;
    return ok(await purgeExpiredAssets({ dryRun }));
  });
}
