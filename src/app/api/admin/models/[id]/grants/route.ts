import { fail, mapDomainError, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  ModelValidationError,
  findModelByModelId,
  getModel,
  setTierGrant,
} from '@/lib/model-catalog';
import { USER_TIERS, isUserTier } from '@/lib/types';
import type { ModelPublic, UserTier } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * C-MODELS-WIRE: the grant-matrix cell of one model - `{tier, allowed}` for `[id]`.
 *
 * `[id]` is the catalog row id (what `GET /api/admin/models` publishes as `id`) or the
 * upstream `modelId` itself. The entry is resolved *first* and the grant table is keyed
 * by `modelId`, so a stale/unknown identifier answers 404 instead of silently creating a
 * grant row for a model that the catalog does not hold.
 */

/** Catalog input errors are 400s (C-CATALOG); anything else is rethrown for a 500. */
function respondToCatalogError(error: unknown): Response {
  if (error instanceof ModelValidationError) return fail(error.message, 400);
  const mapped = mapDomainError(error);
  if (mapped) return mapped;
  throw error;
}

/** Boundary check for the `tier` field: `null` means "not one of the three plans". */
function readTier(value: unknown): UserTier | null {
  return isUserTier(value) ? value : null;
}

/**
 * C-MODELS-WIRE: set one tier switch.
 *
 * The whole input is validated at the boundary (C4): an unknown model is 404, a `tier`
 * that is not one of {@link USER_TIERS} or an `allowed` that is not a boolean is 400 -
 * the grant table is never touched by a half-valid request.
 *
 * @returns `{data:{modelId, tier, allowed}}`; `GET /api/admin/models` and
 *   `GET /api/admin/models/grants` reflect the change immediately (same tables).
 */
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);

    const model: ModelPublic | null = getModel(id) ?? findModelByModelId(id);
    if (!model) return fail('model not found', 404);

    const tier = readTier(parsed.body.tier);
    if (!tier) return fail(`tier must be one of ${USER_TIERS.join(', ')}`, 400);
    const allowed = parsed.body.allowed;
    if (typeof allowed !== 'boolean') return fail('allowed must be a boolean', 400);

    try {
      setTierGrant(model.modelId, tier, allowed);
    } catch (error) {
      return respondToCatalogError(error);
    }
    return ok({ modelId: model.modelId, tier, allowed });
  });
}
