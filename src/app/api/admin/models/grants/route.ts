import { ok, withAdmin } from '@/lib/api-helpers';
import { listModels } from '@/lib/model-catalog';
import { USER_TIERS } from '@/lib/types';
import type { UserTier } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-MODELS-WIRE: the grant matrix read by tier instead of by model.
 *
 * Each tier carries the `modelId`s it is allowed to use, sorted so the console can
 * render and diff the lists without re-sorting. This is the *grant* view, not the
 * reachable-model view: `enabled` is applied by `GET /api/v1/models`, which is why a
 * disabled entry may still be listed here while its switches stay visible in the UI.
 *
 * A model with no grant row at all is allowed for every tier (C-CATALOG default open),
 * and `listModels()` already fills those defaults in, so a freshly added model shows up
 * in all three lists.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => {
    const index: Record<UserTier, string[]> = { basic: [], standard: [], premium: [] };
    for (const model of listModels()) {
      for (const tier of USER_TIERS) {
        if (model.grants[tier]) index[tier].push(model.modelId);
      }
    }
    for (const tier of USER_TIERS) index[tier].sort();
    return ok(index);
  });
}
