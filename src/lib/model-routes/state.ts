import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { getRoute, toOptionalNumber } from './repository';
import { ModelRouteValidationError } from './validation';

/**
 * C-ROUTE-CORE, health block: failure counting, cooldowns and the rotation-cursor reset.
 *
 * A target that fails is **reordered, never removed**: the cooldown ladder (30s, 2min,
 * 5min, capped) is what tells the kernel to put it behind its healthy peers. One success
 * clears the counter, which is how the window shrinks again after a recovery.
 *
 * Routing state is bookkeeping, so every function here degrades instead of throwing on
 * stored data: an unknown route/target returns `null`, and the read path reports targets
 * without a state row as healthy.
 */

/** Cooldown after the 1st, the 2nd and the 3rd (or later) consecutive failure. */
export const ROUTE_COOLDOWN_FIRST_MS = 30_000;
export const ROUTE_COOLDOWN_SECOND_MS = 120_000;
export const ROUTE_COOLDOWN_REPEAT_MS = 300_000;
/** The escalation ladder, low to high; exposed for the console's help text. */
export const ROUTE_COOLDOWN_STEPS_MS: readonly number[] = [
  ROUTE_COOLDOWN_FIRST_MS,
  ROUTE_COOLDOWN_SECOND_MS,
  ROUTE_COOLDOWN_REPEAT_MS,
];

/**
 * The cooldown owed to a target after `failures` consecutive failures:
 * 1 -> 30s, 2 -> 2min, >=3 -> 5min (capped, so a long outage does not grow unbounded).
 * A single success resets the counter through {@link recordRouteOutcome}, which is how
 * the window shrinks again after recovery.
 */
export function routeCooldownForFailures(failures: number): number {
  if (!Number.isFinite(failures) || failures <= 0) return 0;
  if (failures >= 3) return ROUTE_COOLDOWN_REPEAT_MS;
  return failures === 2 ? ROUTE_COOLDOWN_SECOND_MS : ROUTE_COOLDOWN_FIRST_MS;
}

/** Health of one target, as the relay and the console need to see it. */
export interface RouteTargetState {
  targetId: string;
  consecutiveFailures: number;
  /** Epoch ms until which the target is deprioritised; `null` when healthy. */
  cooldownUntil: number | null;
  /** `cooldownUntil > now` at the moment this snapshot was taken. */
  coolingDown: boolean;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
}

export type RouteOutcome = 'success' | 'failure';

/** What {@link recordRouteOutcome} needs. */
export interface RouteOutcomeInput {
  routeId: string;
  targetId: string;
  outcome: RouteOutcome;
  /** Clock override; the second argument of {@link recordRouteOutcome} wins. */
  now?: number;
}

interface TargetStateRow {
  route_id: string;
  target_id: string;
  consecutive_failures: number;
  cooldown_until: number | null;
  last_failure_at: number | null;
  last_success_at: number | null;
}

/** One `model_route_state` row in the shape the kernel reasons about. */
interface StoredTargetState {
  consecutiveFailures: number;
  cooldownUntil: number | null;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
}

function storedFromRow(row: TargetStateRow | undefined): StoredTargetState | null {
  if (!row) return null;
  return {
    consecutiveFailures: Number(row.consecutive_failures),
    cooldownUntil: toOptionalNumber(row.cooldown_until),
    lastFailureAt: toOptionalNumber(row.last_failure_at),
    lastSuccessAt: toOptionalNumber(row.last_success_at),
  };
}

export function toTargetState(
  targetId: string,
  stored: StoredTargetState | null,
  now: number,
): RouteTargetState {
  const cooldownUntil = stored?.cooldownUntil ?? null;
  const coolingDown = cooldownUntil !== null && cooldownUntil > now;
  return {
    targetId,
    consecutiveFailures: stored?.consecutiveFailures ?? 0,
    // The DTO promises `null` while healthy: an expired window must not leak through as a
    // past timestamp, or a consumer checking `cooldownUntil !== null` would keep
    // deprioritising a target that has already recovered. `lastFailureAt` keeps the history.
    cooldownUntil: coolingDown ? cooldownUntil : null,
    coolingDown,
    lastFailureAt: stored?.lastFailureAt ?? null,
    lastSuccessAt: stored?.lastSuccessAt ?? null,
  };
}

export function loadTargetStates(routeId: string): Map<string, StoredTargetState> {
  const states = new Map<string, StoredTargetState>();
  const rows = queryAll<TargetStateRow>('SELECT * FROM model_route_state WHERE route_id = ?', [
    routeId,
  ]);
  for (const row of rows) {
    const stored = storedFromRow(row);
    if (stored) states.set(String(row.target_id), stored);
  }
  return states;
}

function nextState(
  previous: StoredTargetState | null,
  outcome: RouteOutcome,
  now: number,
): StoredTargetState {
  if (outcome === 'success') {
    // "One success clears everything": the next failure starts again at the 30s step.
    return {
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastFailureAt: previous?.lastFailureAt ?? null,
      lastSuccessAt: now,
    };
  }
  const consecutiveFailures = (previous?.consecutiveFailures ?? 0) + 1;
  return {
    consecutiveFailures,
    cooldownUntil: now + routeCooldownForFailures(consecutiveFailures),
    lastFailureAt: now,
    lastSuccessAt: previous?.lastSuccessAt ?? null,
  };
}

function saveState(routeId: string, targetId: string, state: StoredTargetState, now: number): void {
  execute(
    'INSERT INTO model_route_state (route_id, target_id, consecutive_failures, cooldown_until, ' +
      'last_failure_at, last_success_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT (route_id, target_id) DO UPDATE SET ' +
      'consecutive_failures = excluded.consecutive_failures, ' +
      'cooldown_until = excluded.cooldown_until, ' +
      'last_failure_at = excluded.last_failure_at, ' +
      'last_success_at = excluded.last_success_at, updated_at = excluded.updated_at',
    [
      routeId,
      targetId,
      state.consecutiveFailures,
      state.cooldownUntil,
      state.lastFailureAt,
      state.lastSuccessAt,
      Math.trunc(now),
    ],
  );
}

/**
 * C-ROUTE-CORE: record the result of one attempt against one target.
 *
 * A **failure** increments the consecutive counter and pushes the cooldown out to 30s,
 * then 2min, then 5min; a failure of a target that is already cooling extends the window
 * from the new `now`, which is the documented "increasing cooldown". A **success**
 * clears both the counter and the cooldown.
 *
 * Bookkeeping must never break a request, so an unknown route/target returns `null`
 * instead of throwing; only a programming error (an `outcome` that is neither
 * `'success'` nor `'failure'`) raises {@link ModelRouteValidationError}.
 *
 * @param input route, target and outcome; `input.now` is used when `now` is omitted.
 * @param now clock override (epoch ms).
 * @returns the stored health of the target, or `null` when the target is no longer part
 *   of that route.
 */
export function recordRouteOutcome(
  input: RouteOutcomeInput,
  now: number = input?.now ?? Date.now(),
): RouteTargetState | null {
  if (!input || typeof input !== 'object') {
    throw new ModelRouteValidationError('route outcome must be an object');
  }
  if (input.outcome !== 'success' && input.outcome !== 'failure') {
    throw new ModelRouteValidationError("outcome must be 'success' or 'failure'");
  }
  const routeId = typeof input.routeId === 'string' ? input.routeId : '';
  const targetId = typeof input.targetId === 'string' ? input.targetId : '';
  if (routeId.length === 0 || targetId.length === 0) return null;
  const target = queryOne<{ id: string }>(
    'SELECT id FROM model_route_targets WHERE id = ? AND route_id = ?',
    [targetId, routeId],
  );
  if (!target) return null;

  const previous = storedFromRow(
    queryOne<TargetStateRow>(
      'SELECT * FROM model_route_state WHERE route_id = ? AND target_id = ?',
      [routeId, targetId],
    ),
  );
  const state = nextState(previous, input.outcome, now);
  saveState(routeId, targetId, state, now);
  return toTargetState(targetId, state, now);
}

/** C-ROUTE-CORE: convenience wrapper for the success half of {@link recordRouteOutcome}. */
export function recordRouteSuccess(
  routeId: string,
  targetId: string,
  now: number = Date.now(),
): RouteTargetState | null {
  return recordRouteOutcome({ routeId, targetId, outcome: 'success', now }, now);
}

/** C-ROUTE-CORE: convenience wrapper for the failure half of {@link recordRouteOutcome}. */
export function recordRouteFailure(
  routeId: string,
  targetId: string,
  now: number = Date.now(),
): RouteTargetState | null {
  return recordRouteOutcome({ routeId, targetId, outcome: 'failure', now }, now);
}

/**
 * C-ROUTE-CORE: health of every target of a route, in `position` order.
 *
 * Targets that never failed have no state row; they are reported as healthy instead of
 * being skipped, so the console renders the pool without a second query.
 */
export function listRouteTargetStates(
  identifier: unknown,
  now: number = Date.now(),
): RouteTargetState[] {
  const route = getRoute(identifier);
  if (!route) return [];
  const stored = loadTargetStates(route.id);
  return route.targets.map((target) =>
    toTargetState(target.id, stored.get(target.id) ?? null, now),
  );
}

/**
 * C-ROUTE-CORE: clear every failure count, cooldown and rotation cursor of one route.
 *
 * The admin "reset health" action, and the test seam for "start from a clean pool".
 *
 * @returns how many rows were removed (state rows + cursor rows).
 */
export function resetRouteState(identifier: unknown): number {
  const route = getRoute(identifier);
  if (!route) return 0;
  return withTransaction(() => {
    const state = execute('DELETE FROM model_route_state WHERE route_id = ?', [route.id]);
    const cursor = execute('DELETE FROM model_route_cursor WHERE route_id = ?', [route.id]);
    return state.changes + cursor.changes;
  });
}
