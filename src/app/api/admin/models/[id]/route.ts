import { fail, mapDomainError, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import {
  ModelValidationError,
  findModelByModelId,
  getModel,
  setModelEnabled,
} from '@/lib/model-catalog';
import type { ModelPublic } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Same mapping as the collection route: catalog input errors are 400s (C-CATALOG).
 */
function respondToCatalogError(error: unknown): Response {
  if (error instanceof ModelValidationError) return fail(error.message, 400);
  const mapped = mapDomainError(error);
  if (mapped) return mapped;
  throw error;
}

/**
 * C-MODELS-WIRE: switch one catalog entry on or off.
 *
 * `[id]` is the catalog row id (what `GET /api/admin/models` publishes) or the upstream
 * `modelId` itself.
 *
 * `enabled` is orthogonal to the grant matrix: switching a model off keeps its three
 * switches exactly as an operator left them, so re-enabling it restores that matrix
 * instead of silently re-opening every tier. `GET /api/admin/models` reports the new
 * value immediately.
 *
 * @returns `{data: ModelPublic}` with the new `enabled` value; `404` for an unknown
 *   catalog id, `400` when `enabled` is missing or is not a boolean.
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);

    // Resolve before validating the flag: "no such model" is a resource answer (404)
    // and must not be reported as a malformed body when both are wrong. The row id is
    // what `GET /api/admin/models` publishes; the upstream `modelId` is accepted too so
    // an operator (or a script) can address the entry by the name it exists under.
    const model: ModelPublic | null = getModel(id) ?? findModelByModelId(id);
    if (!model) return fail('model not found', 404);

    const enabled = parsed.body.enabled;
    if (typeof enabled !== 'boolean') return fail('enabled must be a boolean', 400);

    try {
      return ok(setModelEnabled(model.id, enabled));
    } catch (error) {
      return respondToCatalogError(error);
    }
  });
}
