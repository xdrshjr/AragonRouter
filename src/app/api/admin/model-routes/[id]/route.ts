import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { deleteRoute, getRoute, updateRoute } from '@/lib/model-routes';
import { respondToRouteError, routeNotFound, toRouteInput } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ADMIN-ROUTE-API: one model route, addressed by row id **or** by `publicModelId`
 * (the kernel resolves both, so a console deep link and a hand-written URL agree).
 *
 * All three handlers run behind `withAdmin` (C-GUARD); a guest gets 401 and a member 403
 * before any route code runs, and neither body contains a route field.
 */

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** C-ADMIN-ROUTE-API: `200 {data: ModelRoutePublic}` or `404`. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    const route = getRoute(id);
    if (!route) return routeNotFound();
    return ok(route);
  });
}

/**
 * C-ADMIN-ROUTE-API: partial update. Omitted fields keep their stored value.
 *
 * `targets`, when present, **replaces the whole pool**: targets are matched on
 * `(providerId, upstreamModelId)`, so a target that survives a save keeps its row id and
 * therefore its failure count, cooldown and rotation weight, while everything not
 * mentioned is deleted (C-ROUTE-CORE). `description`/`systemPrompt` accept `null` to be
 * cleared, and `publicModelId` may only be repeated, never changed.
 *
 * @returns `200 {data: ModelRoutePublic}`; `404` for an unknown id; `400` for malformed
 *   JSON or any invalid field (including an empty or oversized pool).
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const { id } = await context.params;
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    try {
      const updated = updateRoute(id, toRouteInput(parsed.body));
      if (!updated) return routeNotFound();
      return ok(updated);
    } catch (error) {
      return respondToRouteError(error);
    }
  });
}

/**
 * C-ADMIN-ROUTE-API: `204`, always.
 *
 * Deleting a route also deletes its pool, its health rows and its rotation cursor, and
 * disables (never deletes) the `models` catalog row so the tier grants survive a later
 * re-create.
 *
 * The answer is deliberately unconditional: "make this route not exist" is idempotent in
 * this contract, so a retry - or two consoles racing - still gets `204` instead of a 404
 * that would read as "someone else already did something". An unknown id therefore
 * answers `204` too, and the console learns existence from `GET`, not from `DELETE`.
 */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return withAdmin(request, async () => {
    const { id } = await context.params;
    deleteRoute(id);
    // 204 carries no body by definition (`hasNullBodyStatus`), so no envelope here.
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
