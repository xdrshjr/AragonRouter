import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import {
  EgressError,
  type EgressMode,
  type EgressNode,
  type NodeStrategy,
} from '@/lib/egress/types';

import type { EgressPlan, EgressPlanPreview, EgressPlanPreviewNode } from '@/lib/egress/types';
import type { ProviderEgressPublic } from '@/lib/types';
import { listCandidateNodeRows, toEgressNode, getNodeRow } from '@/lib/egress/nodes/repository';
import {
  interleaveNodeLists,
  orderNodes,
  readAirportCursor,
  writeAirportCursor,
  type NodeStub,
} from '@/lib/egress/nodes/selection';
import { AirportValidationError, engineForProtocol } from './nodes/validation';
import { isNodeStrategy } from './types';

/**
 * Provider -> airport binding, and the ordered node plan one request uses.
 *
 * Two decisions are encoded here and both are acceptance criteria:
 *
 *  - **no silent fallback to the server IP.** An empty pool with `allowDirectFallback = 0`
 *    makes `attemptAt()` throw, which the relay answers with `503 no_egress_node`. Falling
 *    back silently would quietly destroy the user's whole reason for the feature;
 *  - **a failed pin never becomes a direct call.** When `pinned_node_id` points at a node that
 *    was deleted, disabled or is unsupported, the plan uses the pool instead - still under the
 *    same fallback rule.
 */

export interface ProviderEgressRow {
  providerId: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  pinnedNodeId: string | null;
  allowDirectFallback: boolean;
  updatedAt: number;
  airports: Array<{ id: string; position: number }>;
}

interface EgressBindingRow {
  provider_id: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  pinned_node_id: string | null;
  allow_direct_fallback: number;
  updated_at: number;
}

const DEFAULT_STRATEGY: NodeStrategy = 'round-robin';

export function readProviderEgress(providerId: string): ProviderEgressRow {
  const row = queryOne<EgressBindingRow>('SELECT * FROM provider_egress WHERE provider_id = ?', [
    providerId,
  ]);
  const airports = queryAll<{ airport_id: string; position: number }>(
    `SELECT airport_id, position FROM provider_egress_airports
      WHERE provider_id = ?
      ORDER BY position ASC, airport_id ASC`,
    [providerId],
  ).map((entry) => ({ id: entry.airport_id, position: Number(entry.position) }));
  if (!row) {
    return {
      providerId,
      mode: 'direct',
      strategy: DEFAULT_STRATEGY,
      pinnedNodeId: null,
      allowDirectFallback: false,
      updatedAt: 0,
      airports,
    };
  }
  return {
    providerId,
    mode: row.mode,
    strategy: row.strategy,
    pinnedNodeId: row.pinned_node_id,
    allowDirectFallback: Number(row.allow_direct_fallback) === 1,
    updatedAt: Number(row.updated_at),
    airports,
  };
}

/** The console's view: names and health counts, never a node address. */
export function getProviderEgressPublic(
  providerId: string,
  now: number = Date.now(),
): ProviderEgressPublic {
  const binding = readProviderEgress(providerId);
  const airports = binding.airports.map((entry) => {
    const row = queryOne<{ name: string }>('SELECT name FROM airports WHERE id = ?', [entry.id]);
    const counts = nodeCounts(entry.id, now);
    return {
      id: entry.id,
      name: row?.name ?? entry.id,
      position: entry.position,
      nodeCount: counts.total,
      healthy: counts.healthy,
    };
  });
  const pinned = binding.pinnedNodeId ? getNodeRow(binding.pinnedNodeId) : undefined;
  return {
    providerId,
    mode: binding.mode,
    strategy: binding.strategy,
    airports,
    pinnedNodeId: binding.pinnedNodeId,
    pinnedNodeName: pinned?.name ?? null,
    allowDirectFallback: binding.allowDirectFallback,
    updatedAt: new Date(binding.updatedAt).toISOString(),
  };
}

function nodeCounts(airportId: string, now: number): { total: number; healthy: number } {
  const row = queryOne<{ total: number; healthy: number }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN health IN ('ok', 'unknown') AND enabled = 1 THEN 1 ELSE 0 END), 0)
              AS healthy
       FROM airport_nodes WHERE airport_id = ?`,
    [airportId],
  );
  void now;
  return { total: row ? Number(row.total) : 0, healthy: row ? Number(row.healthy) : 0 };
}

export interface ProviderEgressInput {
  mode?: EgressMode;
  strategy?: NodeStrategy;
  airportIds?: readonly string[];
  pinnedNodeId?: string | null;
  allowDirectFallback?: boolean;
}

/**
 * Replace a provider's egress binding.
 *
 * `mode: 'airport'` with no airport is a 400 rather than a silently direct provider: that
 * state looks bound in the console while every request leaves from the server IP.
 */
export function putProviderEgress(
  providerId: string,
  input: ProviderEgressInput,
  now: number = Date.now(),
): ProviderEgressPublic {
  // Queried directly instead of through `providers.ts`: that module reads the egress plan,
  // so importing it here would close a `providers -> binding -> providers` cycle.
  const exists = queryOne<{ id: string }>('SELECT id FROM providers WHERE id = ?', [providerId]);
  if (!exists) throw new AirportValidationError('provider not found');
  const current = readProviderEgress(providerId);
  const mode = input.mode ?? current.mode;
  const strategy = input.strategy ?? current.strategy;
  const airportIds = input.airportIds ?? current.airports.map((entry) => entry.id);
  if (mode === 'airport' && airportIds.length === 0) {
    throw new AirportValidationError('mode airport needs at least one airport');
  }
  if (!isNodeStrategy(strategy)) throw new AirportValidationError('unknown strategy');
  for (const id of airportIds) {
    const row = queryOne<{ id: string }>('SELECT id FROM airports WHERE id = ?', [id]);
    if (!row) throw new AirportValidationError('unknown airport in the binding');
  }
  if (input.pinnedNodeId) {
    const row = queryOne<{ id: string }>('SELECT id FROM airport_nodes WHERE id = ?', [
      input.pinnedNodeId,
    ]);
    if (!row) throw new AirportValidationError('unknown pinned node');
  }
  withTransaction(() => {
    execute(
      `INSERT INTO provider_egress
         (provider_id, mode, strategy, pinned_node_id, allow_direct_fallback, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider_id) DO UPDATE SET
         mode = excluded.mode, strategy = excluded.strategy,
         pinned_node_id = excluded.pinned_node_id,
         allow_direct_fallback = excluded.allow_direct_fallback,
         updated_at = excluded.updated_at`,
      [
        providerId,
        mode,
        strategy,
        input.pinnedNodeId ?? null,
        input.allowDirectFallback === true ? 1 : 0,
        now,
      ],
    );
    execute('DELETE FROM provider_egress_airports WHERE provider_id = ?', [providerId]);
    airportIds.forEach((airportId, index) => {
      execute(
        'INSERT INTO provider_egress_airports (provider_id, airport_id, position) VALUES (?, ?, ?)',
        [providerId, airportId, index],
      );
    });
  });
  return getProviderEgressPublic(providerId, now);
}

interface AirportExclusion {
  airportId: string;
  enabled: boolean;
  nodeDisabled: number;
  unsupported: number;
}

function airportExclusions(airportId: string): AirportExclusion {
  const airport = queryOne<{ enabled: number }>('SELECT enabled FROM airports WHERE id = ?', [
    airportId,
  ]);
  const rows = queryAll<{ protocol: string; total: number; enabled: number }>(
    `SELECT protocol, COUNT(*) AS total, COALESCE(SUM(enabled), 0) AS enabled
       FROM airport_nodes WHERE airport_id = ? GROUP BY protocol`,
    [airportId],
  );
  let nodeDisabled = 0;
  let unsupported = 0;
  for (const row of rows) {
    const total = Number(row.total);
    nodeDisabled += total - Number(row.enabled);
    if (engineForProtocol(row.protocol) === 'unsupported') unsupported += Number(row.enabled);
  }
  return {
    airportId,
    enabled: airport ? Number(airport.enabled) === 1 : false,
    nodeDisabled,
    unsupported,
  };
}

interface OrderedAirport {
  airportId: string;
  nodes: EgressNode[];
  cursor: number;
  exclusions: AirportExclusion;
}

/** One airport's nodes in plan order; advances the airport's cursor for round-robin. */
function orderedAirportNodes(
  airportId: string,
  strategy: NodeStrategy,
  now: number,
  commit: boolean,
): OrderedAirport {
  const rows = listCandidateNodeRows(airportId, now);
  const byId = new Map<string, EgressNode>();
  const stubs: NodeStub[] = [];
  for (const row of rows) {
    const node = toEgressNode(row);
    if (!node) continue;
    byId.set(node.id, node);
    stubs.push({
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
    });
  }
  const { cursor } = { cursor: readAirportCursor(airportId).cursor };
  const { ordered, normal } = orderNodes({ stubs, strategy, cursor, now });
  if (commit && strategy === 'round-robin' && normal > 0) {
    writeAirportCursor(airportId, cursor + 1, now);
  }
  return {
    airportId,
    nodes: ordered.map((stub) => byId.get(stub.id)).filter((node): node is EgressNode => Boolean(node)),
    cursor,
    exclusions: airportExclusions(airportId),
  };
}

interface PlanBuild {
  nodes: EgressNode[];
  excluded: Record<string, number>;
  pinnedMissing: boolean;
  cursor: number;
}

function bump(excluded: Record<string, number>, reason: string, by = 1): void {
  excluded[reason] = (excluded[reason] ?? 0) + by;
}

/** The single-node shortcut of a working pin. */
function pinnedNode(pinnedNodeId: string, excluded: Record<string, number>): EgressNode | null {
  const row = getNodeRow(pinnedNodeId);
  if (!row) {
    bump(excluded, 'pinned_node_missing');
    return null;
  }
  const node = toEgressNode(row);
  if (!node || node.engine === 'unsupported' || !node.enabled) {
    bump(excluded, 'pinned_node_missing');
    return null;
  }
  const airport = queryOne<{ enabled: number }>('SELECT enabled FROM airports WHERE id = ?', [
    node.airportId,
  ]);
  if (!airport || Number(airport.enabled) !== 1) {
    bump(excluded, 'pinned_node_missing');
    return null;
  }
  return node;
}

/** Build the merged node list of a binding (shared by the real plan and the preview). */
function buildPlanNodes(
  providerId: string,
  strategy: NodeStrategy,
  binding: ProviderEgressRow,
  now: number,
  commit: boolean,
): PlanBuild {
  const excluded: Record<string, number> = {};
  let pinnedMissing = false;
  if (binding.pinnedNodeId) {
    const pinned = pinnedNode(pinnedNodeIdOf(binding), excluded);
    if (pinned) return { nodes: [pinned], excluded, pinnedMissing, cursor: 0 };
    pinnedMissing = true;
  }
  const ordered = binding.airports.map((entry) => {
    const airport = airportExclusions(entry.id);
    if (!airport.enabled) {
      // Counted here, once: the node counts below come from the shared loop, and bumping them
      // in this branch as well would double every disabled airport's numbers.
      bump(excluded, 'airport_disabled');
      return { airportId: entry.id, nodes: [], cursor: 0, exclusions: airport };
    }
    return orderedAirportNodes(entry.id, strategy, now, commit);
  });
  for (const entry of ordered) {
    bump(excluded, 'node_disabled', entry.exclusions.nodeDisabled);
    bump(excluded, 'protocol_unsupported', entry.exclusions.unsupported);
  }
  const merged = interleaveNodeLists(
    ordered.map((entry) => entry.nodes.map(toStub)),
    ordered[0]?.cursor ?? 0,
  );
  const byId = new Map<string, EgressNode>();
  for (const entry of ordered) for (const node of entry.nodes) byId.set(node.id, node);
  void providerId;
  if (ordered.every((entry) => entry.nodes.length === 0)) bump(excluded, 'no_nodes');
  return {
    nodes: merged.map((stub) => byId.get(stub.id)).filter((node): node is EgressNode => Boolean(node)),
    excluded,
    pinnedMissing,
    cursor: ordered[0]?.cursor ?? 0,
  };
}

function pinnedNodeIdOf(binding: ProviderEgressRow): string {
  return binding.pinnedNodeId ?? '';
}

/** Re-derive a stub from a node; the interleaver only needs the identity. */
function toStub(node: EgressNode): NodeStub {
  return {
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
  };
}

/**
 * The plan one client request uses for one provider.
 *
 * @throws EgressError from `attemptAt()` when the pool is empty and direct fallback is off.
 */
export function resolveEgressPlan(providerId: string, now: number = Date.now()): EgressPlan {
  const binding = readProviderEgress(providerId);
  if (binding.mode !== 'airport') {
    return {
      mode: 'direct',
      allowDirectFallback: true,
      summary: { nodes: 0, excluded: {} },
      attemptAt: () => ({ kind: 'direct' }),
    };
  }
  const built = buildPlanNodes(providerId, binding.strategy, binding, now, true);
  const nodes = built.nodes;
  const fallback = binding.allowDirectFallback;
  if (nodes.length === 0 && fallback) bump(built.excluded, 'direct_fallback');
  return {
    mode: 'airport',
    allowDirectFallback: fallback,
    summary: { nodes: nodes.length, excluded: built.excluded },
    attemptAt(callIndex: number) {
      if (nodes.length === 0) {
        if (fallback) return { kind: 'direct' };
        throw new EgressError(`no healthy egress node for provider "${providerId}"`);
      }
      const index = ((callIndex % nodes.length) + nodes.length) % nodes.length;
      const node = nodes[index] as EgressNode;
      return { kind: 'node', node, engine: node.engine === 'core' ? 'core' : 'builtin' };
    },
  };
}

/**
 * Read-only preview for the console: what the next request would try, and why the rest was
 * excluded. Advances no cursor and writes nothing.
 */
export function previewEgressPlan(providerId: string, now: number = Date.now()): EgressPlanPreview {
  const binding = readProviderEgress(providerId);
  const built = buildPlanNodes(providerId, binding.strategy, binding, now, false);
  return {
    providerId,
    mode: binding.mode,
    strategy: binding.strategy,
    ordered: built.nodes.map(toPreviewNode),
    excluded: built.excluded,
    allowDirectFallback: binding.allowDirectFallback,
    pinnedNodeId: binding.pinnedNodeId,
    pinnedMissing: built.pinnedMissing,
  };
}

function toPreviewNode(node: EgressNode): EgressPlanPreviewNode {
  return {
    nodeId: node.id,
    name: node.name,
    airport: node.airportName,
    health: node.health,
    latencyMs: node.lastLatencyMs,
    engine: node.engine === 'core' ? 'core' : 'builtin',
  };
}

/** Providers bound to at least one airport - used by the overview alerts. */
export function listAirportBoundProviders(): string[] {
  return queryAll<{ provider_id: string }>(
    "SELECT provider_id FROM provider_egress WHERE mode = 'airport'",
  ).map((row) => row.provider_id);
}
