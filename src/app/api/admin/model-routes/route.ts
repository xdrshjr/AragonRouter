import { fail, ok, parseJsonBody, withAdmin } from '@/lib/api-helpers';
import { createRoute, listRoutes } from '@/lib/model-routes';
import { respondToRouteError, sortRoutesForAdmin, toRouteInput } from './_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ADMIN-ROUTE-API: the model-route collection.
 *
 * Both handlers run behind `withAdmin` (C-GUARD): a guest gets
 * `401 {error:{message:"unauthorized"}}`, a `member` gets
 * `403 {error:{message:"forbidden"}}`, and neither answer carries a single route field -
 * the guard resolves the actor before any route code runs.
 *
 * The response never contains a credential or a `base_url`: a route is a pool of
 * `providerId + upstreamModelId`, and `RouteTargetPublic` resolves only the provider
 * *label* and protocol for display.
 */

/**
 * C-ADMIN-ROUTE-API: every route with its pool, ordered by `updatedAt` DESC then `id` DESC.
 *
 * The pool of each route is already in `position` order (failover priority), so the
 * console can render the list without a second request.
 */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, () => ok(sortRoutesForAdmin(listRoutes())));
}

/**
 * C-ADMIN-ROUTE-API: create a route, i.e. a new client-visible model name with a pool.
 *
 * Body (camelCase, all but the first two optional):
 * `{publicModelId, targets: [{providerId, upstreamModelId, weight?, enabled?}],
 *   displayName?, description?, systemPrompt?, strategy?, enabled?, maxAttempts?}`.
 *
 * `createRoute` upserts the `models` row with `provider='route'` and `note=displayName`
 * (C-ROUTE-CORE rule 3), so `model_tier_grants` can gate the new name straight away.
 *
 * @returns `201 {data: ModelRoutePublic}`; `400` for malformed JSON, a missing/invalid
 *   field, an unknown provider, a duplicate target, or a `publicModelId` already in use
 *   (compared case-insensitively); `413` for an oversized body.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming) => {
    const parsed = await parseJsonBody(incoming);
    if (!parsed.ok) return fail(parsed.message, parsed.status);
    try {
      return ok(createRoute(toRouteInput(parsed.body)), 201);
    } catch (error) {
      return respondToRouteError(error);
    }
  });
}
