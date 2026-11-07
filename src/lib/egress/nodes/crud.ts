import { newId, seal } from '@/lib/crypto';
import { execute, withTransaction } from '@/lib/db';
import { getEgressCoreMode } from '@/lib/env';
import { reloadCoreConfigAfterChange } from '@/lib/egress/core/process';
import { invalidateNodeAgent, resetNodeAgents } from '@/lib/egress/dialer/agent';
import type { AirportNodePublic } from '@/lib/types';
import { requireAirportRow } from '@/lib/egress/airports/repository';
import { nodeFingerprint } from '@/lib/egress/subscribe/fingerprint';
import type { ParsedNode } from '@/lib/egress/subscribe/node-shape';
import {
  countNodes,
  getNodeRow,
  listNodeIds,
  findNodeByFingerprint,
  listNodeRows,
  nextNodePosition,
  requireNodeRow,
  toNodePublic,
  type NodeListFilters,
  type NodeRowWithAirport,
} from './repository';
import {
  AirportValidationError,
  coreNameFor,
  engineForProtocol,
  maskCredential,
  normalizeNodeDraft,
  normalizeNodePatch,
  type NodePatch,
} from './validation';

/**
 * Manual node CRUD and the bulk operations the console's selection bar drives.
 *
 * Every mutation that changes where a node connects ends with an agent invalidation: a
 * pooled socket still points at the old endpoint, so keeping it would silently keep using
 * the old settings. `invalidateNodeAgent` retires the agent instead of destroying it, so a
 * response that is still streaming is not cut off.
 */

export { AirportValidationError };

export interface CreateNodeInput {
  airportId: string;
  raw: Record<string, unknown>;
}

/**
 * Add one node by hand (`source='manual'`).
 *
 * Manual nodes survive every sync: the diff only ever looks at `source='subscription'` rows,
 * so an operator's hand-written socks5 node is never pruned by a subscription rewrite.
 */
export function createNode(input: CreateNodeInput, now: number = Date.now()): AirportNodePublic {
  const airport = requireAirportRow(input.airportId);
  const draft = normalizeNodeDraft(input.raw);
  const parsed: ParsedNode = {
    name: draft.name,
    protocol: draft.protocol,
    server: draft.server,
    port: draft.port,
    credential: draft.credential,
    transport: draft.transport,
    security: draft.security,
    sni: draft.sni,
    params: draft.params ?? {},
    informational: false,
  };
  const fingerprint = nodeFingerprint(parsed);
  // A manual node with the same endpoint is the same node: report it instead of creating a
  // duplicate that the rotation would then try twice per request.
  const duplicate = findNodeByFingerprint(airport.id, fingerprint);
  if (duplicate) {
    throw new AirportValidationError('a node with that endpoint already exists in this airport');
  }
  const id = newId();
  const coreName =
    engineForProtocol(draft.protocol) === 'core'
      ? coreNameFor(airport.id, draft.name, draft.server, draft.port)
      : null;
  execute(
    `INSERT INTO airport_nodes
       (id, airport_id, name, group_name, protocol, server, port, transport, security, sni,
        credential_enc, credential_hint, params_json, core_name, fingerprint, source, note,
        enabled, position, health, consecutive_failures, success_count, failure_count,
        created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, 'unknown',
             0, 0, 0, ?, ?)`,
    [
      id,
      airport.id,
      draft.name,
      draft.protocol,
      draft.server,
      draft.port,
      draft.transport,
      draft.security,
      draft.sni,
      draft.credential === null ? null : seal(draft.credential),
      maskCredential(draft.credential),
      draft.params === null ? null : JSON.stringify(draft.params),
      coreName,
      fingerprint,
      draft.note,
      draft.enabled ? 1 : 0,
      nextNodePosition(airport.id),
      now,
      now,
    ],
  );
  recomputeNodeCount(airport.id);
  scheduleCoreReload();
  return toNodePublic(requireNodeRow(id));
}

function scheduleCoreReload(): void {
  if (getEgressCoreMode() !== 'mihomo') return;
  // Never a bare `void reloadCoreConfig()`: a skipped or refused reload has to leave a trace
  // (P1-6), or a new node is silently missing from the core's configuration forever.
  void reloadCoreConfigAfterChange('the node table changed').catch(() => false);
}

/** Recompute `airports.node_count` from the table (never increment, so it cannot drift). */
export function recomputeNodeCount(airportId: string): number {
  const total = countNodes({ airportId });
  execute('UPDATE airports SET node_count = ?, updated_at = ? WHERE id = ?', [
    total,
    Date.now(),
    airportId,
  ]);
  return total;
}

export function getNode(id: string): AirportNodePublic {
  return toNodePublic(requireNodeRow(id));
}

export interface ListNodesResult {
  data: AirportNodePublic[];
  nextCursor: string | null;
}

export function listNodes(filters: NodeListFilters): ListNodesResult {
  const { rows, nextCursor } = listNodeRows(filters);
  return { data: rows.map(toNodePublic), nextCursor };
}

/** The PATCH surface of one node; `position` reorders it inside its airport. */
export function updateNode(id: string, raw: Record<string, unknown>): AirportNodePublic {
  const row = requireNodeRow(id);
  const patch = normalizeNodePatch(raw);
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(patch.name);
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }
  if (patch.note !== undefined) {
    sets.push('note = ?');
    params.push(patch.note);
  }
  if (patch.position !== undefined) {
    sets.push('position = ?');
    params.push(patch.position);
  }
  if (sets.length === 0) return toNodePublic(row);
  sets.push('updated_at = ?');
  params.push(Date.now(), id);
  execute(`UPDATE airport_nodes SET ${sets.join(', ')} WHERE id = ?`, params);
  if (patch.name !== undefined || patch.position !== undefined) invalidateNodeAgent(id);
  return toNodePublic(requireNodeRow(id));
}

/** Delete one node; the airport's counter follows. */
export function deleteNode(id: string): void {
  const row = requireNodeRow(id);
  execute('DELETE FROM airport_nodes WHERE id = ?', [id]);
  recomputeNodeCount(row.airport_id);
  invalidateNodeAgent(id);
  scheduleCoreReload();
}

export type BulkAction = 'enable' | 'disable' | 'delete';

export const BULK_MAX_IDS = 500;

export interface BulkInput {
  action: BulkAction;
  ids: readonly string[];
}

export interface BulkResult {
  affected: number;
}

/**
 * Enable, disable or delete up to {@link BULK_MAX_IDS} nodes at once.
 *
 * Deletion is applied before the id count is checked against the database on purpose: an id
 * that is already gone counts as affected 0 and must not fail the whole batch (the operation
 * is idempotent, like every other delete in this API).
 */
export function bulkNodes(input: BulkInput): BulkResult {
  if (!Array.isArray(input.ids) || input.ids.length === 0) {
    throw new AirportValidationError('ids must be a non-empty array');
  }
  if (input.ids.length > BULK_MAX_IDS) {
    throw new AirportValidationError(`at most ${BULK_MAX_IDS} ids may be changed at once`);
  }
  const ids = Array.from(new Set(input.ids.filter((id): id is string => typeof id === 'string')));
  if (input.action !== 'enable' && input.action !== 'disable' && input.action !== 'delete') {
    throw new AirportValidationError('action must be enable, disable or delete');
  }
  if (ids.length === 0) return { affected: 0 };
  const marks = ids.map(() => '?').join(', ');
  const airports = withTransaction(() => {
    const rows = ids.map((id) => getNodeRow(id)).filter((row): row is NodeRowWithAirport => Boolean(row));
    if (input.action === 'delete') {
      execute(`DELETE FROM airport_nodes WHERE id IN (${marks})`, ids);
    } else {
      execute(
        `UPDATE airport_nodes SET enabled = ?, updated_at = ? WHERE id IN (${marks})`,
        [input.action === 'enable' ? 1 : 0, Date.now(), ...ids],
      );
    }
    return Array.from(new Set(rows.map((row) => row.airport_id)));
  });
  const affected = ids.length;
  for (const airportId of airports) recomputeNodeCount(airportId);
  for (const id of ids) invalidateNodeAgent(id);
  if (input.action === 'delete') scheduleCoreReload();
  return { affected };
}

/** Ids matching the current filters - the console's "select all N" behind a page of rows. */
export function listAllNodeIds(filters: NodeListFilters, cap = 5_000): {
  ids: string[];
  total: number;
  truncated: boolean;
} {
  const total = countNodes(filters);
  const ids = listNodeIds(filters, cap);
  return { ids, total, truncated: ids.length < total };
}

/** Drop every cached agent (engine restart / bulk delete of the whole table). */
export function resetEgressAgents(): void {
  resetNodeAgents();
}

export type { NodePatch };
