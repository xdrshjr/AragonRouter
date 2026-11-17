import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import {
  EgressError,
  type EgressMode,
  type EgressNode,
  type EgressOwner,
  type EgressOwnerKind,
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
import { airportHealthSummary } from './airports/stats';
import { readCoreStatus } from './core/process';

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

/** The three tables one owner kind reads and writes, plus how its errors name it. */
interface OwnerTables {
  binding: string;
  airports: string;
  owners: string;
  subject: string;
}

/**
 * Closed map from owner kind to table names. SQL text is only ever assembled from these
 * constants, never from request data: an unknown kind is refused before a query is built.
 */
const OWNER_TABLES: Readonly<Record<EgressOwnerKind, OwnerTables>> = {
  llm: {
    binding: 'provider_egress',
    airports: 'provider_egress_airports',
    owners: 'providers',
    subject: 'provider',
  },
  capability: {
    binding: 'capability_provider_egress',
    airports: 'capability_provider_egress_airports',
    owners: 'capability_providers',
    subject: 'capability provider',
  },
};

interface ResolvedOwner {
  id: string;
  tables: OwnerTables;
}

/** A bare string is an LLM provider id; the object form names the plane explicitly. */
function resolveOwner(owner: EgressOwner): ResolvedOwner {
  if (typeof owner === 'string') return { id: owner, tables: OWNER_TABLES.llm };
  if (!Object.prototype.hasOwnProperty.call(OWNER_TABLES, owner.kind)) {
    throw new AirportValidationError('unknown egress owner kind');
  }
  return { id: owner.id, tables: OWNER_TABLES[owner.kind] };
}

export function readProviderEgress(owner: EgressOwner): ProviderEgressRow {
  const { id: providerId, tables } = resolveOwner(owner);
  const row = queryOne<EgressBindingRow>(
    `SELECT * FROM ${tables.binding} WHERE provider_id = ?`,
    [providerId],
  );
  const airports = queryAll<{ airport_id: string; position: number }>(
    `SELECT airport_id, position FROM ${tables.airports}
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
  owner: EgressOwner,
  now: number = Date.now(),
): ProviderEgressPublic {
  const providerId = resolveOwner(owner).id;
  const binding = readProviderEgress(owner);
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

/**
 * Node counts of one airport for the console's binding dialog.
 *
 * `healthy` comes from {@link airportHealthSummary}, the same protocol-aware fold the airport
 * table renders: counting the `health` column here as well made this dialog promise
 * "38/40 healthy" for an airport whose egress plan was empty, which is the same defect (D-1)
 * the summary fix closed on the other screen. One rule, one source.
 *
 * `total` stays every stored row, disabled ones included - the column counts the airport's
 * nodes, not the nodes that happen to be usable right now.
 */
function nodeCounts(airportId: string, now: number): { total: number; healthy: number } {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  return {
    total: row ? Number(row.total) : 0,
    healthy: airportHealthSummary(airportId, now).healthy,
  };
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
  owner: EgressOwner,
  input: ProviderEgressInput,
  now: number = Date.now(),
): ProviderEgressPublic {
  const { id: providerId, tables } = resolveOwner(owner);
  // Queried directly instead of through `providers.ts`: that module reads the egress plan,
  // so importing it here would close a `providers -> binding -> providers` cycle.
  const exists = queryOne<{ id: string }>(`SELECT id FROM ${tables.owners} WHERE id = ?`, [
    providerId,
  ]);
  if (!exists) throw new AirportValidationError(`${tables.subject} not found`);
  const current = readProviderEgress(owner);
  const mode = input.mode ?? current.mode;
  const strategy = input.strategy ?? current.strategy;
  const airportIds = input.airportIds ?? current.airports.map((entry) => entry.id);
  // The body of an admin route reaches this point as JSON of any shape: a wrong type is the
  // caller's mistake (a 400), not a database constraint or a TypeError (a 500).
  if (mode !== 'direct' && mode !== 'airport') {
    throw new AirportValidationError('mode must be "direct" or "airport"');
  }
  if (!Array.isArray(airportIds) || airportIds.some((id) => typeof id !== 'string')) {
    throw new AirportValidationError('airportIds must be a list of airport ids');
  }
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
      `INSERT INTO ${tables.binding}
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
    execute(`DELETE FROM ${tables.airports} WHERE provider_id = ?`, [providerId]);
    airportIds.forEach((airportId, index) => {
      execute(
        `INSERT INTO ${tables.airports} (provider_id, airport_id, position) VALUES (?, ?, ?)`,
        [providerId, airportId, index],
      );
    });
  });
  return getProviderEgressPublic(owner, now);
}

interface AirportExclusion {
  airportId: string;
  enabled: boolean;
  nodeDisabled: number;
  unsupported: number;
  /** Enabled nodes whose protocol needs the core, while the core is configured but down. */
  coreUnavailable: number;
}

/**
 * Why a node cannot be dialed *right now*, independent of its health.
 *
 * `unsupported` is the engine configuration (no mihomo at all); `core_unavailable` is a
 * configured core that is not running. The second one used to be unreachable - the reason
 * was declared in the DTO, rendered by the console and never produced - so during a core
 * crash window the nodes stayed in the plan, `dispatch.ts` answered 503, and the preview
 * showed an empty exclusion list (P1-2 / C-6).
 */
function undialableReason(protocol: string): 'unsupported' | 'core_unavailable' | null {
  const engine = engineForProtocol(protocol);
  if (engine === 'unsupported') return 'unsupported';
  if (engine === 'core' && !readCoreStatus().running) return 'core_unavailable';
  return null;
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
  let coreUnavailable = 0;
  for (const row of rows) {
    const total = Number(row.total);
    nodeDisabled += total - Number(row.enabled);
    const reason = undialableReason(row.protocol);
    if (reason === 'unsupported') unsupported += Number(row.enabled);
    if (reason === 'core_unavailable') coreUnavailable += Number(row.enabled);
  }
  return {
    airportId,
    enabled: airport ? Number(airport.enabled) === 1 : false,
    nodeDisabled,
    unsupported,
    coreUnavailable,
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
    // A node whose engine is configured but down is no candidate either: keeping it in the
    // plan would fail the request inside the dialer (503 from `dispatch.ts`) instead of being
    // explained by the exclusion counters.
    if (undialableReason(node.protocol) !== null) continue;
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
  const { cursor } = readAirportCursor(airportId);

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
  // A zero is not an exclusion: it would render an empty row ("0 nodes disabled") in the
  // preview, so the counter is only created when something was really excluded.
  if (by === 0) return;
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
  // The same undialable rule the pool applies: a pin that cannot be dialed right now (a
  // protocol the configured engine does not carry, or a core that is configured but down) is
  // missing, and the plan falls back to the pool instead of dialing a lane that cannot exist.
  // Without this branch a pinned `vless` node ignored a stopped core entirely.
  if (!node || undialableReason(node.protocol) !== null || !node.enabled) {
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
    bump(excluded, 'core_unavailable', entry.exclusions.coreUnavailable);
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
export function resolveEgressPlan(owner: EgressOwner, now: number = Date.now()): EgressPlan {
  const { id: providerId, tables } = resolveOwner(owner);
  const binding = readProviderEgress(owner);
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
        throw new EgressError(`no healthy egress node for ${tables.subject} "${providerId}"`);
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
export function previewEgressPlan(owner: EgressOwner, now: number = Date.now()): EgressPlanPreview {
  const providerId = resolveOwner(owner).id;
  const binding = readProviderEgress(owner);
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
