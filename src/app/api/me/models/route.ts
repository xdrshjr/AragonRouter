import { okList, withAuth } from '@/lib/api-helpers';
import { listModels, modelsForTier } from '@/lib/model-catalog';
import { ROUTE_CATALOG_PROVIDER, listRoutes, type ModelRoutePublic } from '@/lib/model-routes';
import { getUserById } from '@/lib/users';
import {
  DEFAULT_USER_TIER,
  isUserTier,
  type AuthContext,
  type ModelPublic,
  type MyModelPublic,
} from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * C-ME-API `GET /api/me/models`: the enabled models this account may actually use.
 *
 * Runs behind `withAuth`, so a guest gets `401 {error:{message:"unauthorized"}}` and
 * `200 {data: MyModelPublic[]}` otherwise.
 *
 * **Selection.** An admin is not tier limited (the same rule `resolveKeyAccess` applies
 * to admin-owned keys), so it sees every enabled catalog entry. A member sees
 * `modelsForTier(<its tier>)`, i.e. enabled entries whose grant cell is open - which is
 * exactly the set `/api/v1/models` will let a key of that account call, so the console
 * cannot advertise a model the relay would refuse with a 403.
 *
 * **Shape.** The response is a projection, not the catalog row: `{modelId,
 * displayName, provider, note, kind}`. The catalog row id, the `enabled` flag and the
 * grant matrix stay on the admin surface, and no upstream credential or `base_url` can
 * appear here because the providers table is never read.
 *
 * A session whose account row vanished (deleted between authentication and this read)
 * falls back to the lowest tier: fail closed, never "unrestricted".
 */

/**
 * C-ME-MODELS: the member-facing DTO. `kind` now lives on `MyModelPublic` itself
 * (src/lib/types.ts), so this name is kept only so an existing import of the
 * route-local alias keeps compiling.
 */
export type MyRouteModelPublic = MyModelPublic;

/** The catalog entry point one actor is allowed to read a model from. */
function authorizedModels(context: AuthContext): ModelPublic[] {
  if (context.user.role === 'admin') {
    return listModels().filter((model) => model.enabled);
  }
  const owner = getUserById(context.user.id);
  const tier = owner && isUserTier(owner.tier) ? owner.tier : DEFAULT_USER_TIER;
  return modelsForTier(tier);
}

/**
 * Every route, keyed by its public model name.
 *
 * Disabled routes are included on purpose: a catalog row that still points at a route
 * must render its real label even after an admin switched the pool off, and a route read
 * failure must not empty the list.
 */
function routesByPublicModelId(): Map<string, ModelRoutePublic> {
  const byId = new Map<string, ModelRoutePublic>();
  try {
    for (const route of listRoutes()) byId.set(route.publicModelId, route);
  } catch (error) {
    console.error('[me/models] unable to read the model routes:', error);
  }
  return byId;
}

/** Narrow a catalog entry to the member-facing DTO (C-ME-API + C-ME-MODELS). */
function toMyModel(model: ModelPublic, routes: Map<string, ModelRoutePublic>): MyModelPublic {
  const route = routes.get(model.modelId);
  if (!route && model.provider !== ROUTE_CATALOG_PROVIDER) {
    return {
      modelId: model.modelId,
      // A plain catalog entry carries no display-name column: report "none" rather than
      // repeating the model id, so the console decides how to label the row.
      displayName: null,
      provider: model.provider,
      note: model.note,
    };
  }
  return {
    modelId: model.modelId,
    // The route owns the human-facing name; the catalog note mirrors it as a fallback for
    // a route row that is already gone from `model_routes`.
    displayName: route?.displayName ?? model.note ?? null,
    provider: ROUTE_CATALOG_PROVIDER,
    note: route?.description ?? model.note,
    kind: 'route',
  };
}

/** Locale-independent ordering: the panel renders this list as-is. */
function byModelId(left: MyModelPublic, right: MyModelPublic): number {
  if (left.modelId === right.modelId) return 0;
  return left.modelId < right.modelId ? -1 : 1;
}

export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (_incoming, context) => {
    const routes = routesByPublicModelId();
    const models = authorizedModels(context)
      .map((model) => toMyModel(model, routes))
      .sort(byModelId);
    return okList(models);
  });
}
