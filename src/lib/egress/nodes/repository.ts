import { open } from '@/lib/crypto';
import { queryAll, queryOne } from '@/lib/db';
import {
  isAirportProtocol,
  type AirportProtocol,
  type EgressEngine,
  type EgressNode,
  type NodeHealth,
} from '@/lib/egress/types';
import type { AirportNodePublic } from '@/lib/types';
import { engineForProtocol } from './validation';

/** One `airport_nodes` row, exactly as stored. */
export interface AirportNodeRow {
  id: string;
  airport_id: string;
  name: string;
  group_name: string | null;
  protocol: string;
  server: string;
  port: number;
  transport: string | null;
  security: string | null;
  sni: string | null;
  credential_enc: string | null;
  credential_hint: string | null;
  params_json: string | null;
  core_name: string | null;
  fingerprint: string;
  source: 'subscription' | 'manual';
  note: string | null;
  enabled: number;
  position: number;
  health: NodeHealth;
  consecutive_failures: number;
  cooldown_until: number | null;
  last_latency_ms: number | null;
  last_checked_at: number | null;
  last_ok_at: number | null;
  last_error: string | null;
  last_probe_source: string | null;
  success_count: number;
  failure_count: number;
  missing_since: number | null;
  created_at: number;
  updated_at: number;
}

/** A row plus the airport it belongs to (the list joins once, never per row). */
export interface NodeRowWithAirport extends AirportNodeRow {
  airport_name: string;
}

export class NodeNotFoundError extends Error {
  constructor(message = 'node not found') {
    super(message);
    this.name = 'NodeNotFoundError';
  }
}

export const DEFAULT_NODE_LIMIT = 50;
export const MAX_NODE_LIMIT = 200;

function iso(value: number | null): string | null {
  return value === null || value === undefined ? null : new Date(Number(value)).toISOString();
}

/** Parse the stored parameter JSON defensively: a corrupt blob must not blank the table. */
export function readNodeParams(row: AirportNodeRow): Record<string, string> | null {
  if (!row.params_json) return null;
  try {
    const parsed: unknown = JSON.parse(row.params_json);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') params[key] = value;
      else if (typeof value === 'number' || typeof value === 'boolean') params[key] = String(value);
    }
    return Object.keys(params).length > 0 ? params : null;
  } catch {
    return null;
  }
}

/**
 * The row's protocol as the domain type.
 *
 * A subscription may carry a protocol this build does not know; it is stored (so the console
 * can show it) but it never becomes an `EgressNode`, because nothing could dial it.
 */
export function nodeProtocol(row: AirportNodeRow): AirportProtocol | null {
  return isAirportProtocol(row.protocol) ? row.protocol : null;
}

/** The console DTO; never the credential, never the ciphertext. */
/**
 * Parameters whose value is a credential, not a setting.
 *
 * They stay in `params_json` because the core configuration needs them, but a DTO must never
 * carry them in clear text: the detail dialog renders `key=value` and the API hands the row to
 * any administrator's browser.
 */
const SECRET_PARAM_KEY = /password|passwd|secret|token|^plugin$|private/i;

/** The node's stored parameters with credential-shaped values masked. */
export function readPublicParams(row: AirportNodeRow): Record<string, string> | null {
  const params = readNodeParams(row);
  if (!params) return null;
  const masked: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    masked[key] = SECRET_PARAM_KEY.test(key) && value.length > 0 ? '••••' : value;
  }
  return masked;
}

export function toNodePublic(row: NodeRowWithAirport): AirportNodePublic {
  return {
    id: row.id,
    airportId: row.airport_id,
    airportName: row.airport_name,
    name: row.name,
    groupName: row.group_name,
    protocol: row.protocol,
    server: row.server,
    port: Number(row.port),
    transport: row.transport,
    security: row.security,
    sni: row.sni,
    credentialHint: row.credential_hint,
    params: readPublicParams(row),
    coreName: row.core_name,
    engine: engineForProtocol(row.protocol),
    source: row.source,
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
    health: row.health,
    consecutiveFailures: Number(row.consecutive_failures),
    cooldownUntil: iso(row.cooldown_until),
    lastLatencyMs: row.last_latency_ms === null ? null : Number(row.last_latency_ms),
    lastCheckedAt: iso(row.last_checked_at),
    lastOkAt: iso(row.last_ok_at),
    lastError: row.last_error,
    missingSince: iso(row.missing_since),
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  };
}

/** The relay/engine view: no secret, no ciphertext, no note. */
export function toEgressNode(row: NodeRowWithAirport): EgressNode | null {
  const protocol = nodeProtocol(row);
  if (!protocol) return null;
  return {
    id: row.id,
    airportId: row.airport_id,
    airportName: row.airport_name,
    name: row.name,
    protocol,
    server: row.server,
    port: Number(row.port),
    transport: row.transport,
    security: row.security,
    sni: row.sni,
    coreName: row.core_name,
    engine: engineForProtocol(protocol) as EgressEngine | 'unsupported',
    enabled: Number(row.enabled) === 1,
    position: Number(row.position),
    health: row.health,
    cooldownUntil: row.cooldown_until === null ? null : Number(row.cooldown_until),
    consecutiveFailures: Number(row.consecutive_failures),
    lastLatencyMs: row.last_latency_ms === null ? null : Number(row.last_latency_ms),
  };
}

/** Decrypt one node's credential; the only place the plaintext is produced. */
export function openNodeCredential(nodeId: string): string | null {
  const row = queryOne<{ credential_enc: string | null }>(
    'SELECT credential_enc FROM airport_nodes WHERE id = ?',
    [nodeId],
  );
  if (!row || !row.credential_enc) return null;
  return open(row.credential_enc);
}

export interface NodeListFilters {
  airportId?: string | null;
  search?: string | null;
  health?: string | null;
  protocol?: string | null;
  enabled?: boolean | null;
  /** `degraded` + `failing`: the "unhealthy" shortcut of the console filter bar. */
  onlyUnhealthy?: boolean;
  limit?: number | string | null;
  cursor?: string | null;
}

export function parseNodeLimit(value: number | string | null | undefined): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_NODE_LIMIT;
  return Math.min(Math.trunc(parsed), MAX_NODE_LIMIT);
}

export function encodeNodeCursor(row: { position: number; id: string }): string {
  return `${Number(row.position)}|${row.id}`;
}

export function parseNodeCursor(
  cursor: string | null | undefined,
): { position: number; id: string } | null {
  if (typeof cursor !== 'string' || cursor.length === 0) return null;
  const separator = cursor.indexOf('|');
  if (separator <= 0) return null;
  const position = Number.parseInt(cursor.slice(0, separator), 10);
  const id = cursor.slice(separator + 1);
  if (!Number.isFinite(position) || id.length === 0) return null;
  return { position, id };
}

/** The WHERE clause shared by the list, the id list and the bulk "select all". */
export function buildNodeFilter(
  filters: NodeListFilters,
): { condition: string; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (filters.airportId) {
    conditions.push('n.airport_id = ?');
    params.push(filters.airportId);
  }
  if (typeof filters.search === 'string' && filters.search.trim().length > 0) {
    conditions.push("(n.name LIKE ? ESCAPE '\\' OR n.server LIKE ? ESCAPE '\\')");
    const pattern = `%${filters.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    params.push(pattern, pattern);
  }
  if (filters.health) {
    conditions.push('n.health = ?');
    params.push(filters.health);
  }
  if (filters.onlyUnhealthy) conditions.push("n.health IN ('degraded', 'failing')");
  if (filters.protocol) {
    conditions.push('n.protocol = ?');
    params.push(filters.protocol);
  }
  if (filters.enabled === true) conditions.push('n.enabled = 1');
  if (filters.enabled === false) conditions.push('n.enabled = 0');
  return {
    condition: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

export interface ListNodesResult {
  rows: NodeRowWithAirport[];
  nextCursor: string | null;
}

/** One page of nodes, `position` order (the order a plan would use). */
export function listNodeRows(filters: NodeListFilters = {}): ListNodesResult {
  const limit = parseNodeLimit(filters.limit);
  const { condition, params } = buildNodeFilter(filters);
  const conditions = condition ? [condition.replace(/^WHERE /, '')] : [];
  const cursor = parseNodeCursor(filters.cursor);
  if (cursor) {
    conditions.push('(n.position > ? OR (n.position = ? AND n.id > ?))');
    params.push(cursor.position, cursor.position, cursor.id);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = queryAll<NodeRowWithAirport>(
    `SELECT n.*, a.name AS airport_name
       FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
       ${where}
      ORDER BY n.position ASC, n.id ASC LIMIT ?`,
    [...params, limit + 1],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return { rows: page, nextCursor: hasMore && last ? encodeNodeCursor(last) : null };
}

/** Every id matching the filters - the console's "select all N" needs them all. */
export function listNodeIds(filters: NodeListFilters = {}, cap = 5_000): string[] {
  const { condition, params } = buildNodeFilter(filters);
  const rows = queryAll<{ id: string }>(
    `SELECT n.id FROM airport_nodes n ${condition} ORDER BY n.position ASC, n.id ASC LIMIT ?`,
    [...params, cap],
  );
  return rows.map((row) => row.id);
}

export function countNodes(filters: NodeListFilters = {}): number {
  const { condition, params } = buildNodeFilter(filters);
  const row = queryOne<{ total: number }>(
    `SELECT COUNT(*) AS total FROM airport_nodes n ${condition}`,
    params,
  );
  return row ? Number(row.total) : 0;
}

export function getNodeRow(id: string): NodeRowWithAirport | undefined {
  return queryOne<NodeRowWithAirport>(
    `SELECT n.*, a.name AS airport_name
       FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE n.id = ?`,
    [id],
  );
}

/** @throws NodeNotFoundError; a deleted id and an unknown id are the same answer. */
export function requireNodeRow(id: string): NodeRowWithAirport {
  const row = getNodeRow(id);
  if (!row) throw new NodeNotFoundError();
  return row;
}

export function findNodeByFingerprint(airportId: string, fingerprint: string): AirportNodeRow | undefined {
  return queryOne<AirportNodeRow>(
    'SELECT * FROM airport_nodes WHERE airport_id = ? AND fingerprint = ?',
    [airportId, fingerprint],
  );
}

export function nextNodePosition(airportId: string): number {
  const row = queryOne<{ next: number | null }>(
    'SELECT MAX(position) AS next FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  const value = row?.next;
  return value === null || value === undefined ? 0 : Number(value) + 1;
}

export function countCoreNames(coreName: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM airport_nodes WHERE core_name = ?',
    [coreName],
  );
  return row ? Number(row.total) : 0;
}

/** Node counters of the whole installation, for the engine status card. */
export function countNodesByEngine(): { total: number; supported: number; unsupported: number } {
  const rows = queryAll<{ protocol: string; total: number }>(
    'SELECT protocol, COUNT(*) AS total FROM airport_nodes GROUP BY protocol',
  );
  let total = 0;
  let unsupported = 0;
  for (const row of rows) {
    const count = Number(row.total);
    total += count;
    if (engineForProtocol(row.protocol) === 'unsupported') unsupported += count;
  }
  return { total, supported: total - unsupported, unsupported };
}

/**
 * Candidate rows for a plan: enabled, dialable, and belonging to an enabled airport.
 *
 * `unsupported` and disabled nodes are filtered here rather than in the ordering function,
 * so they can never appear in a plan by accident (a design invariant, not an optimisation).
 */
export function listCandidateNodeRows(airportId: string, now: number): NodeRowWithAirport[] {
  return queryAll<NodeRowWithAirport>(
    `SELECT n.*, a.name AS airport_name
       FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE n.airport_id = ? AND n.enabled = 1 AND a.enabled = 1
        AND n.health <> 'unsupported'
        AND (n.missing_since IS NULL)
      ORDER BY n.position ASC, n.id ASC`,
    [airportId],
  ).filter((row) => engineForProtocol(row.protocol) !== 'unsupported');
}

/** Rows a patrol round may inspect: enabled nodes of enabled airports. */
export function listProbeCandidateRows(limit: number, now: number): NodeRowWithAirport[] {
  return queryAll<NodeRowWithAirport>(
    `SELECT n.*, a.name AS airport_name
       FROM airport_nodes n JOIN airports a ON a.id = n.airport_id
      WHERE n.enabled = 1 AND a.enabled = 1 AND n.health <> 'unsupported'
      ORDER BY (CASE WHEN n.health = 'failing' AND (n.cooldown_until IS NULL OR n.cooldown_until <= ?)
                     THEN 0 ELSE 1 END),
               n.last_checked_at IS NOT NULL, n.last_checked_at ASC, n.position ASC
      LIMIT ?`,
    [now, limit],
  );
}
