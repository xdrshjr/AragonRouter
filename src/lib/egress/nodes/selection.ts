import { execute, queryOne, withTransaction } from '@/lib/db';
import type { EgressNode, NodeHealth, NodeStrategy } from '@/lib/egress/types';
import { listCandidateNodeRows, toEgressNode } from './repository';

/**
 * Node ordering for one client request.
 *
 * Structurally identical to `provider-credentials/selection.ts` - four tiers, the strategy
 * applies to the first tier only, cooling nodes are *reordered* and never removed - because
 * an operator who understands the key pool must not have to learn a second set of rules for
 * the nodes. The cursor lives per airport (`airport_cursor`, scope `egress`), so a request
 * that spans two airports advances both by their own schedule.
 */

export const AIRPORT_CURSOR_SCOPE = 'egress';

export interface NodeStub {
  id: string;
  airportId: string;
  position: number;
  health: NodeHealth;
  cooldownUntil: number | null;
  consecutiveFailures: number;
  enabled: boolean;
  engine: EgressNode['engine'];
  protocol: string;
  lastLatencyMs: number | null;
}

export interface OrderNodesInput {
  stubs: readonly NodeStub[];
  strategy: NodeStrategy;
  cursor: number;
  now: number;
  rng?: () => number;
}

function rotate<T>(items: readonly T[], start: number): T[] {
  if (items.length === 0) return [];
  const offset = ((start % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

/** Fisher-Yates with an injectable generator, so a `random` plan can be asserted. */
export function shuffleNodes<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.min(index, Math.floor(rng() * (index + 1)));
    const held = copy[index] as T;
    copy[index] = copy[swap] as T;
    copy[swap] = held;
  }
  return copy;
}

interface Tiers {
  normal: NodeStub[];
  degraded: NodeStub[];
  observation: NodeStub[];
  cooling: NodeStub[];
}

/** One pass, each stub in exactly one tier (cooling wins over everything). */
function partition(stubs: readonly NodeStub[], now: number): Tiers {
  const tiers: Tiers = { normal: [], degraded: [], observation: [], cooling: [] };
  for (const stub of stubs) {
    if (stub.cooldownUntil !== null && stub.cooldownUntil > now) tiers.cooling.push(stub);
    else if (stub.health === 'failing') tiers.observation.push(stub);
    else if (stub.health === 'degraded') tiers.degraded.push(stub);
    else tiers.normal.push(stub);
  }
  return tiers;
}

/**
 * Order candidates in the four documented tiers.
 *
 * 1. `normal` - `ok` or `unknown` and not cooling: the strategy applies here only.
 * 2. `degraded` - succeeded but slowly; slowest last, so it is used after the healthy ones.
 * 3. `observation` - `failing` with the cooldown over: fewest strikes first.
 * 4. `cooling` - still cooling, soonest to recover first. Never removed: a fully cooling pool
 *    must still be able to serve a request instead of answering 503.
 */
export function orderNodes(input: OrderNodesInput): { ordered: NodeStub[]; normal: number } {
  const { stubs, strategy, cursor, now } = input;
  const tiers = partition(stubs, now);
  const byPosition = (a: NodeStub, b: NodeStub): number =>
    a.position - b.position || a.id.localeCompare(b.id);
  const normal = [...tiers.normal].sort(byPosition);
  const arranged =
    strategy === 'failover'
      ? normal
      : strategy === 'random'
        ? shuffleNodes(normal, input.rng)
        : rotate(normal, cursor);
  return {
    ordered: [
      ...arranged,
      ...tiers.degraded.sort(
        (a, b) => (a.lastLatencyMs ?? 0) - (b.lastLatencyMs ?? 0) || byPosition(a, b),
      ),
      ...tiers.observation.sort(
        (a, b) => a.consecutiveFailures - b.consecutiveFailures || byPosition(a, b),
      ),
      ...tiers.cooling.sort(
        (a, b) => (a.cooldownUntil ?? 0) - (b.cooldownUntil ?? 0) || byPosition(a, b),
      ),
    ],
    normal: normal.length,
  };
}

/** The stubs of one airport, in candidate order. */
export function listAirportNodeStubs(airportId: string, now: number = Date.now()): NodeStub[] {
  return listCandidateNodeRows(airportId, now)
    .map(toEgressNode)
    .filter((node): node is EgressNode => node !== null)
    .map((node) => ({
      id: node.id,
      airportId: node.airportId,
      position: node.position,
      health: node.health,
      cooldownUntil: node.cooldownUntil,
      consecutiveFailures: node.consecutiveFailures,
      enabled: node.enabled,
      engine: node.engine,
      protocol: node.protocol,
      lastLatencyMs: node.lastLatencyMs,
    }));
}

export interface AirportCursor {
  cursor: number;
  state: string | null;
}

export function readAirportCursor(
  airportId: string,
  scope: string = AIRPORT_CURSOR_SCOPE,
): AirportCursor {
  const row = queryOne<{ cursor: number; state: string | null }>(
    'SELECT cursor, state FROM airport_cursor WHERE airport_id = ? AND scope = ?',
    [airportId, scope],
  );
  return { cursor: row ? Number(row.cursor) : 0, state: row?.state ?? null };
}

/** Persist the cursor; called inside the transaction that also reads it. */
export function writeAirportCursor(
  airportId: string,
  cursor: number,
  now: number,
  scope: string = AIRPORT_CURSOR_SCOPE,
): void {
  execute(
    `INSERT INTO airport_cursor (airport_id, scope, cursor, state, updated_at)
     VALUES (?, ?, ?, NULL, ?)
     ON CONFLICT (airport_id, scope)
     DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
    [airportId, scope, cursor % Number.MAX_SAFE_INTEGER, now],
  );
}

/**
 * The order one client request uses for one airport.
 *
 * Round-robin advances the cursor once per *request* and only when the normal tier is not
 * empty - the same rule as the credential pool, so an airport of dead nodes cannot burn the
 * rotation.
 */
export function selectAirportNodeOrder(
  airportId: string,
  strategy: NodeStrategy,
  now: number = Date.now(),
  rng?: () => number,
): NodeStub[] {
  const stubs = listAirportNodeStubs(airportId, now);
  if (strategy !== 'round-robin') {
    return orderNodes({ stubs, strategy, cursor: readAirportCursor(airportId).cursor, now, rng })
      .ordered;
  }
  return withTransaction(() => {
    const cursor = readAirportCursor(airportId).cursor;
    const { ordered, normal } = orderNodes({ stubs, strategy, cursor, now });
    if (normal > 0) writeAirportCursor(airportId, cursor + 1, now);
    return ordered;
  });
}

/** Read-only preview for the console and for `previewEgressPlan`; moves nothing. */
export function previewAirportNodeOrder(
  airportId: string,
  strategy: NodeStrategy,
  now: number = Date.now(),
  rng?: () => number,
): NodeStub[] {
  const stubs = listAirportNodeStubs(airportId, now);
  return orderNodes({ stubs, strategy, cursor: readAirportCursor(airportId).cursor, now, rng })
    .ordered;
}

/**
 * Merge several airport orders into one, round-robin across the airports.
 *
 * The merge is deliberately interleaved instead of concatenated: concatenation would let the
 * first airport's forty-eight nodes fill the whole plan and starve the second airport, which
 * contradicts the reason the operator bound more than one airport.
 *
 * @param lists already ordered per airport, in `provider_egress_airports.position` order.
 * @param cursor rotation start, so two consecutive requests do not start at the same list.
 */
export function interleaveNodeLists(lists: readonly NodeStub[][], cursor = 0): NodeStub[] {
  const nonEmpty = lists.filter((list) => list.length > 0);
  if (nonEmpty.length === 0) return [];
  const offset = ((cursor % nonEmpty.length) + nonEmpty.length) % nonEmpty.length;
  // The cursor decides which airport goes first, so two consecutive requests interleave
  // the same lists in a different rotation instead of always favouring airport #1.
  const rotated = [...nonEmpty.slice(offset), ...nonEmpty.slice(0, offset)];
  const longest = Math.max(...rotated.map((list) => list.length));
  const merged: NodeStub[] = [];
  for (let round = 0; round < longest; round += 1) {
    for (const list of rotated) {
      const next = list[round];
      if (next) merged.push(next);
    }
  }
  return merged;
}
