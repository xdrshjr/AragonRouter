/**
 * C-ROUTE-CORE: model routes ("virtual models"), their pools, and the routing kernel.
 *
 * A route is the *one* model name a client sees; behind it sits a pool of upstream
 * targets (`provider + upstream model`). The module owns everything that does not touch
 * HTTP or forwarding: CRUD and validation, the rotation cursor, per-target failure
 * counting and cooldowns, and the `models` catalog row that lets `model_tier_grants`
 * gate the route.
 *
 * The code is split by block so a single file stays reviewable - it used to be one
 * 1400-line module, over the project's `MAX_FILE_LINES`:
 *
 *  - `./validation` - limits, the domain error and every normalizer (the edge);
 *  - `./repository` - row types, mappers, loaders and the read side;
 *  - `./crud`       - create / update / delete and the catalog hand-off;
 *  - `./state`      - failure counting, cooldowns and the reset action;
 *  - `./selection`  - failover / round-robin / weighted selection and the previews.
 *
 * This barrel only re-exports: it carries no logic and imports nothing else, so the
 * module graph stays a DAG. Consumers keep importing the whole contract from
 * `@/lib/model-routes`, and every name and signature below is unchanged.
 */

export {
  ModelRouteValidationError,
  ROUTE_PUBLIC_MODEL_ID_MAX_LENGTH,
  ROUTE_DISPLAY_NAME_MAX_LENGTH,
  ROUTE_DESCRIPTION_MAX_LENGTH,
  ROUTE_SYSTEM_PROMPT_MAX_LENGTH,
  ROUTE_UPSTREAM_MODEL_ID_MAX_LENGTH,
  ROUTE_TARGETS_MIN,
  ROUTE_TARGETS_MAX,
  ROUTE_TARGET_WEIGHT_MIN,
  ROUTE_TARGET_WEIGHT_MAX,
  DEFAULT_ROUTE_TARGET_WEIGHT,
  ROUTE_MAX_ATTEMPTS_MIN,
  ROUTE_MAX_ATTEMPTS_MAX,
  DEFAULT_ROUTE_MAX_ATTEMPTS,
  normalizePublicModelId,
  normalizeSystemPrompt,
  requireRouteProtocol,
} from './validation';

export {
  ROUTE_CATALOG_PROVIDER,
  createRoute,
  updateRoute,
  deleteRoute,
} from './crud';

export {
  ROUTE_COOLDOWN_FIRST_MS,
  ROUTE_COOLDOWN_SECOND_MS,
  ROUTE_COOLDOWN_REPEAT_MS,
  ROUTE_COOLDOWN_STEPS_MS,
  routeCooldownForFailures,
  recordRouteOutcome,
  recordRouteSuccess,
  recordRouteFailure,
  listRouteTargetStates,
  resetRouteState,
} from './state';

export { listRoutes, listEnabledRoutes, getRoute, findRouteByPublicModelId } from './repository';

export { selectRouteTargets, previewRoute, previewRoutePools } from './selection';

export type {
  RouteExclusionReason,
  RouteTargetExclusion,
  RouteSelection,
  RouteSelectionOptions,
  RoutePreview,
} from './selection';

export type { RouteTargetState, RouteOutcome, RouteOutcomeInput } from './state';

export type { ListRoutesOptions } from './repository';

/* DTOs live in `types.ts`; re-exported here because the contract documents both paths. */
export type {
  ModelRouteInput,
  ModelRoutePublic,
  RouteTargetInput,
  RouteTargetPublic,
  RoutingStrategy,
} from '@/lib/types';
export { ROUTING_STRATEGIES, isRoutingStrategy } from '@/lib/types';
