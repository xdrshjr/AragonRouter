import { fail, mapDomainError, notFound } from '@/lib/api-helpers';
import {
  DEFAULT_ROUTE_TARGET_WEIGHT,
  ModelRouteValidationError,
  listRouteTargetStates,
  previewRoutePools,
  requireRouteProtocol,
  type RouteExclusionReason,
  type RouteSelection,
  type RouteTargetExclusion,
} from '@/lib/model-routes';
import type {
  ModelRouteInput,
  ModelRoutePublic,
  Protocol,
  RouteTargetPublic,
  RoutingStrategy,
} from '@/lib/types';

/**
 * C-ADMIN-ROUTE-API plumbing shared by the three handlers of this folder.
 *
 * The handlers stay thin on purpose: `withAdmin` owns authentication, `parseJsonBody`
 * owns body hygiene, `@/lib/model-routes` owns validation and storage, and this module owns
 * the two things that are neither - the C4 error mapping for the route domain and the
 * preview projection the console renders.
 *
 * Nothing here reads a provider credential or a `base_url`: `RouteTargetPublic` carries
 * the provider *label* and protocol only, so no admin response of this surface can echo
 * an upstream secret even by accident.
 */

/** The health fields a preview shows for one target. */
interface TargetHealth {
  coolingDown: boolean;
  consecutiveFailures: number;
  cooldownUntil: number | null;
}

/** A target with no state row (or with every counter cleared). */
const HEALTHY_TARGET: TargetHealth = {
  coolingDown: false,
  consecutiveFailures: 0,
  cooldownUntil: null,
};

/** One preview entry: exactly the five fields C-ADMIN-ROUTE-API documents. */
export interface RoutePreviewSelected {
  targetId: string;
  providerName: string;
  protocol: Protocol;
  upstreamModelId: string;
  weight: number;
}

/**
 * One candidate of the pool, usable or not.
 *
 * `eligible: false` entries are kept instead of dropped so the console can explain why a
 * configured target never receives traffic (a switched-off target, a disabled or deleted
 * provider, or - the interesting one - a provider that speaks the other protocol).
 */
export interface RoutePreviewCandidate {
  targetId: string;
  providerId: string;
  providerName: string;
  protocol: Protocol;
  upstreamModelId: string;
  weight: number;
  /** Stored pool position, so the console can show the failover order. */
  position: number;
  /** 0-based attempt index for an eligible target; `null` when it cannot serve. */
  order: number | null;
  eligible: boolean;
  /** Machine reason when `eligible` is false; `null` for a usable target. */
  reason: RouteExclusionReason | null;
  /** One sentence for `reason`; `null` for a usable target. */
  message: string | null;
  /** A cooling-down target is still eligible, it is merely attempted last (C-ROUTE-CORE). */
  coolingDown: boolean;
  consecutiveFailures: number;
  cooldownUntil: number | null;
}

/** C-ADMIN-ROUTE-API: the dry-run answer of `POST /[id]/preview`. */
export interface RoutePreviewPayload {
  routeId: string;
  publicModelId: string;
  displayName: string;
  description: string | null;
  strategy: RoutingStrategy;
  enabled: boolean;
  maxAttempts: number;
  /** The pool `selected`/`candidates` describe. */
  protocol: Protocol;
  /** What would be injected into the body; `null` means "leave the body alone". */
  effectiveSystemPrompt: string | null;
  /** The targets the relay would try, in attempt order. */
  selected: RoutePreviewSelected[];
  /** Every target of the pool: attempt order first, then the excluded ones. */
  candidates: RoutePreviewCandidate[];
}

/**
 * C4 mapping for the route domain.
 *
 * `ModelRouteValidationError` is the kernel's "the caller sent something unusable"
 * (C-ROUTE-CORE documents it as a 400); every other known domain error goes through
 * `mapDomainError`, and an unexpected throw is re-raised so `withAdmin` answers 500
 * instead of blaming the request.
 */
export function respondToRouteError(error: unknown): Response {
  if (error instanceof ModelRouteValidationError) return fail(error.message, 400);
  const mapped = mapDomainError(error);
  if (mapped) return mapped;
  throw error;
}

/** The 404 envelope for an identifier that matches no route (nor a `publicModelId`). */
export function routeNotFound(): Response {
  return notFound('route not found');
}

/**
 * The admin list order: `updatedAt` DESC, `id` DESC as the tie-break.
 *
 * `listRoutes()` sorts by `created_at` (that is the relay-side contract), while the
 * console shows the most recently *edited* route first. Re-stating the order here keeps
 * the kernel untouched and the wire contract exact.
 */
export function sortRoutesForAdmin(routes: ModelRoutePublic[]): ModelRoutePublic[] {
  return [...routes].sort((left, right) => {
    if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
    if (left.id === right.id) return 0;
    return left.id < right.id ? 1 : -1;
  });
}

/**
 * Read a parsed body as a route payload.
 *
 * No field is re-validated here: `createRoute`/`updateRoute` are the single validating
 * boundary for route input (lengths, ranges, existing providers, duplicate targets) and
 * they raise `ModelRouteValidationError`, which becomes the 400 envelope. Keys the kernel
 * does not read are simply ignored, so a caller cannot smuggle `id` or `createdAt` in.
 */
export function toRouteInput(body: Record<string, unknown>): ModelRouteInput {
  return body as unknown as ModelRouteInput;
}

/**
 * The protocol explicitly requested by `?protocol=`, or `null` when the caller omitted it.
 *
 * A present but unknown value is a 400 rather than a silent default: guessing would make
 * the console show one pool while the gateway used the other.
 *
 * @throws ModelRouteValidationError when the query parameter is not a served protocol.
 */
export function readRequestedProtocol(request: Request): Protocol | null {
  const raw = new URL(request.url).searchParams.get('protocol');
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return requireRouteProtocol(trimmed);
}

function healthOf(states: Map<string, TargetHealth>, targetId: string): TargetHealth {
  const state = states.get(targetId);
  if (!state) return HEALTHY_TARGET;
  return {
    coolingDown: state.coolingDown,
    consecutiveFailures: state.consecutiveFailures,
    cooldownUntil: state.cooldownUntil,
  };
}

function toSelectedTarget(target: RouteTargetPublic): RoutePreviewSelected {
  return {
    targetId: target.id,
    providerName: target.providerName,
    protocol: target.protocol,
    upstreamModelId: target.upstreamModelId,
    weight: target.weight,
  };
}

function toEligibleCandidate(
  target: RouteTargetPublic,
  order: number,
  health: TargetHealth,
): RoutePreviewCandidate {
  return {
    targetId: target.id,
    providerId: target.providerId,
    providerName: target.providerName,
    protocol: target.protocol,
    upstreamModelId: target.upstreamModelId,
    weight: target.weight,
    position: target.position,
    order,
    eligible: true,
    reason: null,
    message: null,
    ...health,
  };
}

function toExcludedCandidate(
  exclusion: RouteTargetExclusion,
  target: RouteTargetPublic | undefined,
  position: number,
  health: TargetHealth,
): RoutePreviewCandidate {
  return {
    targetId: exclusion.targetId,
    providerId: exclusion.providerId,
    providerName: exclusion.providerName,
    protocol: exclusion.protocol,
    upstreamModelId: exclusion.upstreamModelId,
    weight: target?.weight ?? DEFAULT_ROUTE_TARGET_WEIGHT,
    position: target?.position ?? position,
    order: null,
    eligible: false,
    reason: exclusion.reason,
    message: exclusion.message,
    ...health,
  };
}

/**
 * Flatten one selection into the preview candidate list.
 *
 * Health comes from `listRouteTargetStates`, which covers **every** target - including the
 * excluded ones, whose health `RouteSelection.states` cannot describe because they never
 * become candidates.
 */
function toPreviewCandidates(
  route: ModelRoutePublic,
  selection: RouteSelection,
  now: number,
): RoutePreviewCandidate[] {
  const targets = new Map(route.targets.map((target) => [target.id, target] as const));
  const states = new Map(
    listRouteTargetStates(route.id, now).map((state) => [state.targetId, state] as const),
  );
  const usable = selection.candidates.map((target, order) =>
    toEligibleCandidate(target, order, healthOf(states, target.id)),
  );
  const excluded = selection.excluded.map((exclusion, index) =>
    toExcludedCandidate(
      exclusion,
      targets.get(exclusion.targetId),
      route.targets.length + index,
      healthOf(states, exclusion.targetId),
    ),
  );
  return [...usable, ...excluded];
}

/**
 * Build the dry-run answer for one route and one protocol pool.
 *
 * Uses `previewRoutePools`, which selects with `advanceCursor: false`: looking at a pool
 * must not steal a round-robin turn, must not touch a failure counter and never contacts
 * an upstream. Disabled routes are previewed on purpose - an admin has to be able to
 * inspect a pool before switching it on.
 *
 * @param identifier route row id or `publicModelId`.
 * @param requested the protocol the caller asked for, or `null` to describe the pool of the
 *   route's primary (first) target.
 * @param now clock override, so tests never have to sleep through a cooldown.
 * @returns `null` when no route matches `identifier`.
 */
export function buildRoutePreview(
  identifier: unknown,
  requested: Protocol | null,
  now: number = Date.now(),
): RoutePreviewPayload | null {
  const pools = previewRoutePools(identifier, now);
  if (!pools) return null;
  const route = pools.route;
  const protocol = requested ?? route.targets[0]?.protocol ?? 'anthropic';
  const selection = protocol === 'openai' ? pools.openai : pools.anthropic;
  return {
    routeId: route.id,
    publicModelId: route.publicModelId,
    displayName: route.displayName,
    description: route.description,
    strategy: route.strategy,
    enabled: route.enabled,
    maxAttempts: route.maxAttempts,
    protocol: selection.protocol,
    effectiveSystemPrompt: route.systemPrompt,
    selected: selection.candidates.map(toSelectedTarget),
    candidates: toPreviewCandidates(route, selection, now),
  };
}
