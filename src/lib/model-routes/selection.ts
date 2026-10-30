import { execute, queryAll, queryOne } from '@/lib/db';
import type { ModelRoutePublic, Protocol, RouteTargetPublic, RoutingStrategy } from '@/lib/types';
import { getRoute } from './repository';
import { loadTargetStates, toTargetState, type RouteTargetState } from './state';
import { requireRouteProtocol } from './validation';

/**
 * C-ROUTE-CORE, routing kernel: which target should this request try first?
 *
 *  1. **Cooldown reorders, it never removes.** A cooling-down target is still usable - it
 *     just moves to the tail, so a pool whose every member is cooling still answers.
 *  2. **Selection reads live provider state.** The DTO carries a provider snapshot for
 *     display, but this module re-reads `providers`, so disabling a provider takes effect
 *     on the next request instead of the next route edit.
 *  3. **The protocol boundary is explicit.** There is no cross-protocol translation, so a
 *     target whose provider speaks the other protocol is excluded *and reported*.
 *
 * `failover` follows `position`, `round-robin` rotates a persisted per-(route, protocol)
 * cursor, and `weighted` runs smooth weighted round-robin over the healthy targets. The
 * read path degrades instead of throwing: a corrupt cursor or a broken state row starts a
 * fresh, deterministic cycle and never fails a client request.
 */

/** Why a target of a pool cannot be used for a given inbound protocol. */
export type RouteExclusionReason =
  | 'target_disabled'
  | 'provider_disabled'
  | 'provider_missing'
  | 'no_credential'
  | 'protocol_mismatch';

/** One excluded target, with a message the console may show verbatim. */
export interface RouteTargetExclusion {
  targetId: string;
  providerId: string;
  providerName: string;
  upstreamModelId: string;
  /** Protocol of the target's provider (its snapshot when the provider is gone). */
  protocol: Protocol;
  reason: RouteExclusionReason;
  message: string;
}

/** The ordered answer to "which target should this request try first?". */
export interface RouteSelection {
  routeId: string;
  publicModelId: string;
  protocol: Protocol;
  strategy: RoutingStrategy;
  /** Failure budget the relay must respect (1..5). */
  maxAttempts: number;
  /**
   * Usable targets in the exact order to attempt them: healthy ones first,
   * cooling-down ones at the tail.
   */
  candidates: RouteTargetPublic[];
  /** Health of each candidate, **same order** as {@link candidates}. */
  states: RouteTargetState[];
  /** Targets that can never serve this protocol, with the reason. */
  excluded: RouteTargetExclusion[];
}

/** Knobs of a selection; all optional, so the relay can call it with nothing. */
export interface RouteSelectionOptions {
  /** Clock used for cooldown comparisons. Inject it in tests instead of sleeping. */
  now?: number;
  /**
   * Move the rotation cursor (default `true`). Previews pass `false` so looking at a
   * pool does not steal a round-robin turn from a real request.
   */
  advanceCursor?: boolean;
}

/** Both protocol pools of one route, as the console previews them. */
export interface RoutePreview {
  route: ModelRoutePublic;
  anthropic: RouteSelection;
  openai: RouteSelection;
}

/** The provider facts routing needs: the switch, the protocol and whether any key is on. */
interface ProviderStatus {
  enabled: boolean;
  protocol: Protocol;
  /** At least one enabled credential in the provider's pool. */
  hasCredential: boolean;
}

/** The persisted rotation state of one `(route, protocol)` pair. */
interface CursorState {
  cursor: number;
  state: string | null;
}

/** Selection context: the route/protocol pair plus the injected clock and cursor flag. */
interface OrderContext {
  routeId: string;
  protocol: Protocol;
  now: number;
  advanceCursor: boolean;
}

interface WeightedPick {
  pickedId: string | null;
  nextWeights: Record<string, number>;
}

/**
 * Live provider state, read on every selection so console edits take effect at once.
 *
 * Deliberately a projection of three columns instead of `getProvider()`: routing only
 * needs the switch and the protocol, and it must never decrypt an upstream credential on
 * the request path.
 */
function loadProviderStatuses(targets: RouteTargetPublic[]): Map<string, ProviderStatus> {
  const statuses = new Map<string, ProviderStatus>();
  const ids = Array.from(new Set(targets.map((target) => target.providerId)));
  if (ids.length === 0) return statuses;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = queryAll<{ id: string; enabled: number; protocol: string; usable_keys: number }>(
    `SELECT id, enabled, protocol,
            (SELECT COUNT(*) FROM provider_credentials c
              WHERE c.provider_id = providers.id AND c.enabled = 1) AS usable_keys
       FROM providers WHERE id IN (${placeholders})`,
    ids,
  );
  for (const row of rows) {
    statuses.set(String(row.id), {
      enabled: Number(row.enabled) === 1,
      protocol: row.protocol as Protocol,
      hasCredential: Number(row.usable_keys) > 0,
    });
  }
  return statuses;
}

function exclusion(
  target: RouteTargetPublic,
  reason: RouteExclusionReason,
  protocol: Protocol,
  message: string,
): RouteTargetExclusion {
  return {
    targetId: target.id,
    providerId: target.providerId,
    providerName: target.providerName,
    upstreamModelId: target.upstreamModelId,
    protocol,
    reason,
    message,
  };
}

/**
 * Why this target cannot serve this protocol, or `null` when it can.
 *
 * The checks are ordered so the most specific explanation wins: a switched-off target is
 * reported as such even if its provider is also disabled, and a protocol mismatch is
 * reported before the provider's own state (a mismatched target is not broken, it is
 * simply built for the other endpoint).
 */
function exclusionFor(
  target: RouteTargetPublic,
  protocol: Protocol,
  statuses: Map<string, ProviderStatus>,
): RouteTargetExclusion | null {
  if (!target.enabled) {
    return exclusion(target, 'target_disabled', target.protocol, 'target is switched off');
  }
  const provider = statuses.get(target.providerId);
  const targetProtocol = provider?.protocol ?? target.protocol;
  if (targetProtocol !== protocol) {
    return exclusion(
      target,
      'protocol_mismatch',
      targetProtocol,
      `provider speaks ${targetProtocol}, this endpoint speaks ${protocol}`,
    );
  }
  if (!provider) {
    return exclusion(
      target,
      'provider_missing',
      targetProtocol,
      'the provider of this target no longer exists',
    );
  }
  if (!provider.enabled) {
    return exclusion(target, 'provider_disabled', targetProtocol, 'provider is switched off');
  }
  if (!provider.hasCredential) {
    return exclusion(
      target,
      'no_credential',
      targetProtocol,
      'the provider has no enabled key; add one on its Keys page',
    );
  }
  return null;
}

function partitionTargets(
  targets: RouteTargetPublic[],
  protocol: Protocol,
  statuses: Map<string, ProviderStatus>,
): { usable: RouteTargetPublic[]; excluded: RouteTargetExclusion[] } {
  const usable: RouteTargetPublic[] = [];
  const excluded: RouteTargetExclusion[] = [];
  for (const target of targets) {
    const reason = exclusionFor(target, protocol, statuses);
    if (reason) excluded.push(reason);
    else usable.push(target);
  }
  return { usable, excluded };
}

function compareByPosition(left: RouteTargetPublic, right: RouteTargetPublic): number {
  if (left.position !== right.position) return left.position - right.position;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function readCursor(routeId: string, protocol: Protocol): CursorState | null {
  const row = queryOne<{ cursor: number; state: string | null }>(
    'SELECT cursor, state FROM model_route_cursor WHERE route_id = ? AND protocol = ?',
    [routeId, protocol],
  );
  if (!row) return null;
  return { cursor: Number(row.cursor), state: row.state === null ? null : String(row.state) };
}

function writeCursor(ctx: OrderContext, cursor: number, state: string | null): void {
  execute(
    'INSERT INTO model_route_cursor (route_id, protocol, cursor, state, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?) ON CONFLICT (route_id, protocol) DO UPDATE SET ' +
      'cursor = excluded.cursor, state = excluded.state, updated_at = excluded.updated_at',
    [ctx.routeId, ctx.protocol, cursor, state, Math.trunc(ctx.now)],
  );
}

/** Parse the smoothed-weight blob; a corrupt blob starts a fresh cycle, never throws. */
function parseWeightState(raw: string | null): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    const weights = (parsed as { weights?: unknown } | null)?.weights;
    if (!weights || typeof weights !== 'object') return {};
    const result: Record<string, number> = {};
    for (const [id, value] of Object.entries(weights as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) result[id] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * One round of smooth weighted round-robin.
 *
 * Every target gains its weight, the largest current weight wins, and the winner pays the
 * total weight back. With weights 1 and 3 the four consecutive picks are `B, A, B, B` -
 * exactly the documented 1:3 ratio over any window of four requests - and the light target
 * is spread evenly instead of being front- or back-loaded. Ties go to the earlier target
 * in `position` order, which keeps the result deterministic.
 */
function smoothWeightedPick(
  targets: RouteTargetPublic[],
  current: Record<string, number>,
): WeightedPick {
  if (targets.length === 0) return { pickedId: null, nextWeights: {} };
  let total = 0;
  let picked: RouteTargetPublic | null = null;
  let pickedWeight = Number.NEGATIVE_INFINITY;
  const nextWeights: Record<string, number> = {};
  for (const target of targets) {
    const weight = (current[target.id] ?? 0) + target.weight;
    total += target.weight;
    nextWeights[target.id] = weight;
    if (weight > pickedWeight) {
      pickedWeight = weight;
      picked = target;
    }
  }
  if (!picked) return { pickedId: null, nextWeights };
  nextWeights[picked.id] = pickedWeight - total;
  return { pickedId: picked.id, nextWeights };
}

function rotateRoundRobin(targets: RouteTargetPublic[], ctx: OrderContext): RouteTargetPublic[] {
  if (targets.length === 0) return [];
  const stored = readCursor(ctx.routeId, ctx.protocol);
  const current = stored?.cursor ?? 0;
  const start = ((current % targets.length) + targets.length) % targets.length;
  if (ctx.advanceCursor) writeCursor(ctx, current + 1, stored?.state ?? null);
  return [...targets.slice(start), ...targets.slice(0, start)];
}

function orderByWeight(targets: RouteTargetPublic[], ctx: OrderContext): RouteTargetPublic[] {
  if (targets.length === 0) return [];
  const stored = readCursor(ctx.routeId, ctx.protocol);
  const pick = smoothWeightedPick(targets, parseWeightState(stored?.state ?? null));
  if (ctx.advanceCursor) {
    writeCursor(ctx, (stored?.cursor ?? 0) + 1, JSON.stringify({ weights: pick.nextWeights }));
  }
  const picked = pick.pickedId
    ? targets.find((target) => target.id === pick.pickedId)
    : undefined;
  if (!picked) return targets;
  return [picked, ...targets.filter((target) => target.id !== picked.id)];
}

/**
 * Order the usable targets for one strategy.
 *
 * Healthy targets come first and cooling-down targets follow in `position` order for
 * every strategy: a cooled-down target is still the right answer once everything else
 * has failed, so it is deprioritised, never dropped.
 */
function orderCandidates(
  strategy: RoutingStrategy,
  healthy: RouteTargetPublic[],
  cooling: RouteTargetPublic[],
  ctx: OrderContext,
): RouteTargetPublic[] {
  const preferred = [...healthy].sort(compareByPosition);
  const tail = [...cooling].sort(compareByPosition);
  if (strategy === 'round-robin') return [...rotateRoundRobin(preferred, ctx), ...tail];
  if (strategy === 'weighted') return [...orderByWeight(preferred, ctx), ...tail];
  return [...preferred, ...tail];
}

/**
 * C-ROUTE-CORE: the ordered candidates for one inbound request.
 *
 * `failover` follows `position`; `round-robin` rotates a persisted per-(route, protocol)
 * cursor; `weighted` runs smooth weighted round-robin over the healthy targets. In all
 * three, targets that are disabled, whose provider is disabled or gone, or whose provider
 * speaks the other protocol are excluded (and reported in `excluded`), while a target
 * that is merely cooling down is moved to the tail.
 *
 * The call is **stateful** for the rotation strategies: it advances the cursor unless
 * `options.advanceCursor === false`. Pass `options.now` in tests instead of sleeping.
 *
 * @throws ModelRouteValidationError never for stored data: the read path degrades
 *   instead of throwing, so a broken cursor cannot fail a client request.
 */
export function selectRouteTargets(
  route: ModelRoutePublic,
  protocol: Protocol,
  options: RouteSelectionOptions = {},
): RouteSelection {
  const now = options.now ?? Date.now();
  const statuses = loadProviderStatuses(route.targets);
  const stored = loadTargetStates(route.id);
  const { usable, excluded } = partitionTargets(route.targets, protocol, statuses);
  const stateOf = (targetId: string): RouteTargetState =>
    toTargetState(targetId, stored.get(targetId) ?? null, now);
  // One health read per candidate; the pool is capped at ROUTE_TARGETS_MAX.
  const health = new Map(usable.map((target) => [target.id, stateOf(target.id)] as const));
  const healthy = usable.filter((target) => !health.get(target.id)?.coolingDown);
  const cooling = usable.filter((target) => health.get(target.id)?.coolingDown === true);
  const ctx: OrderContext = {
    routeId: route.id,
    protocol,
    now,
    advanceCursor: options.advanceCursor ?? true,
  };
  const candidates = orderCandidates(route.strategy, healthy, cooling, ctx);
  return {
    routeId: route.id,
    publicModelId: route.publicModelId,
    protocol,
    strategy: route.strategy,
    maxAttempts: route.maxAttempts,
    candidates,
    states: candidates.map((target) => stateOf(target.id)),
    excluded,
  };
}

/**
 * C-ROUTE-CORE: preview the pool of one route for one protocol **without** moving the
 * rotation cursor.
 *
 * This is what the console renders, including the targets that are unavailable because
 * their provider speaks the other protocol.
 *
 * @returns `null` when no route matches. Disabled routes are included on purpose: an
 *   admin must be able to inspect a route before switching it on.
 */
export function previewRoute(
  identifier: unknown,
  protocol: Protocol,
  options: RouteSelectionOptions = {},
): RouteSelection | null {
  const accepted = requireRouteProtocol(protocol);
  const route = getRoute(identifier);
  if (!route) return null;
  return selectRouteTargets(route, accepted, { ...options, advanceCursor: false });
}

/** C-ROUTE-CORE: both protocol pools of one route, as one preview payload. */
export function previewRoutePools(
  identifier: unknown,
  now: number = Date.now(),
): RoutePreview | null {
  const route = getRoute(identifier);
  if (!route) return null;
  return {
    route,
    anthropic: selectRouteTargets(route, 'anthropic', { now, advanceCursor: false }),
    openai: selectRouteTargets(route, 'openai', { now, advanceCursor: false }),
  };
}
