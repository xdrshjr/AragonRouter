import {
  type AirportListQuery, type AirportNodeIdsPayload, type AirportNodePublic,
  type AirportNodesPage, type AirportNodesQuery, type AirportPublic, type AirportSyncReport,
  type AirportSyncRun, type AirportTestSummary, type BulkNodesInput, type BulkNodesResult,
  type CreateAirportPayload, type CreateAirportResult, type CreateNodePayload,
  type EgressPlanPreview, type EgressStatusPayload, type ProviderEgressInput,
  type ProviderEgressPublic, type UpdateAirportPayload, type UpdateNodePayload,
} from '@/components/console/types';
import { readCount } from './shapes';
import { adminRequest } from './transport';
import {
  dataOf, listOf, normalizeAirport, normalizeEgressStatus, normalizeNode, normalizeNodeProbe,
  normalizePreview, normalizeProviderEgress, normalizeSyncReport, normalizeSyncRun,
  normalizeTestSummary, objectOf, type AirportNodeProbe,
} from './airports-shapes';

/**
 * C-EGRESS: the airport egress client (subscriptions, nodes, engines, provider bindings).
 *
 * Every call rides the shared `/api/admin/**` transport, so a 401 raises the shell's
 * session-expiry signal and a 403 stays `forbidden` for the panels to translate. The wire
 * shapes are normalised in `./airports-shapes` before the UI sees them; this file only
 * declares endpoints and the two pure query builders (which is why they are unit-tested).
 */

/** `encodeURIComponent` for one addressable id. */
function enc(id: string): string {
  return encodeURIComponent(id);
}

function queryOf(params: URLSearchParams): string {
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

function withPaging(params: URLSearchParams, input: AirportNodesQuery): URLSearchParams {
  if (typeof input.limit === 'number' && Number.isFinite(input.limit) && input.limit > 0) {
    params.set('limit', String(Math.trunc(input.limit)));
  }
  if (typeof input.cursor === 'string' && input.cursor.length > 0) params.set('cursor', input.cursor);
  return params;
}

/** `GET /api/admin/airports` query; empty filters are omitted. */
export function buildAirportsQuery(input: AirportListQuery = {}): string {
  const params = new URLSearchParams();
  const search = typeof input.search === 'string' ? input.search.trim() : '';
  if (search.length > 0) params.set('search', search);
  if (typeof input.enabled === 'boolean') params.set('enabled', input.enabled ? '1' : '0');
  return queryOf(withPaging(params, input));
}

/** `GET .../[id]/nodes` and `GET /api/admin/nodes/ids` query; "any" is omitted. */
export function buildNodesQuery(input: AirportNodesQuery = {}): string {
  const params = new URLSearchParams();
  const search = typeof input.search === 'string' ? input.search.trim() : '';
  if (search.length > 0) params.set('search', search);
  if (input.health) params.set('health', input.health);
  if (input.protocol) params.set('protocol', input.protocol);
  if (typeof input.enabled === 'boolean') params.set('enabled', input.enabled ? '1' : '0');
  if (input.onlyUnhealthy === true) params.set('onlyUnhealthy', '1');
  // Only the global `/nodes/ids` endpoint reads it; the airport-scoped list gets the scope
  // from its own path.
  if (typeof input.airportId === 'string' && input.airportId.length > 0) {
    params.set('airportId', input.airportId);
  }
  return queryOf(withPaging(params, input));
}

/** The options of a batch test (`budgetMs` is capped by the server). */
export interface AirportTestOptions {
  limit?: number;
  onlyEnabled?: boolean;
  onlyUnhealthy?: boolean;
}

/** The answer of one node test, re-exported so callers import it from the scope file. */
export type { AirportNodeProbe } from './airports-shapes';

/* ---- airports ---- */

/** C-EGRESS: every airport, in the server's order. */
export async function listAirports(
  input: AirportListQuery = {}, signal?: AbortSignal,
): Promise<AirportPublic[]> {
  const payload = await adminRequest(`/airports${buildAirportsQuery(input)}`, { signal });
  return listOf(payload, 'airport').rows.map(normalizeAirport);
}

/** C-EGRESS: one airport. */
export async function getAirport(id: string, signal?: AbortSignal): Promise<AirportPublic> {
  const payload = await adminRequest(`/airports/${enc(id)}`, { signal });
  return normalizeAirport(dataOf(payload, 'airport'));
}

/** C-EGRESS: create an airport (201); `syncNow` returns the first report with it. */
export async function createAirport(
  input: CreateAirportPayload, signal?: AbortSignal,
): Promise<CreateAirportResult> {
  const payload = await adminRequest('/airports', { method: 'POST', body: input, signal });
  const data = objectOf(dataOf(payload, 'airport'), 'airport');
  const airport = normalizeAirport(data.airport);
  const sync = data.sync === undefined || data.sync === null ? null : normalizeSyncReport(data.sync);
  return sync === null ? { airport } : { airport, sync };
}

/** C-EGRESS: partial update; an omitted `subscriptionUrl` keeps the stored one. */
export async function updateAirport(
  id: string, patch: UpdateAirportPayload, signal?: AbortSignal,
): Promise<AirportPublic> {
  const payload = await adminRequest(`/airports/${enc(id)}`, {
    method: 'PATCH', body: patch, signal,
  });
  return normalizeAirport(dataOf(payload, 'airport'));
}

/** C-EGRESS: delete an airport; its nodes and provider bindings go with it (204). */
export async function deleteAirport(id: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/airports/${enc(id)}`, { method: 'DELETE', signal });
}

/**
 * C-EGRESS: import the subscription. `dryRun` writes no node but still leaves a run row,
 * which is what makes preview-then-apply honest: only Apply sends `dryRun: false`.
 */
export async function syncAirport(
  id: string, options: { dryRun?: boolean } = {}, signal?: AbortSignal,
): Promise<AirportSyncReport> {
  const payload = await adminRequest(`/airports/${enc(id)}/sync`, {
    method: 'POST', body: { dryRun: options.dryRun === true }, signal,
  });
  return normalizeSyncReport(dataOf(payload, 'sync report'));
}

/** C-EGRESS: the stored sync history of one airport, newest first. */
export async function listSyncRuns(
  airportId: string, limit?: number, signal?: AbortSignal,
): Promise<AirportSyncRun[]> {
  const path = `/airports/${enc(airportId)}/runs${buildNodesQuery({ limit })}`;
  return listOf(await adminRequest(path, { signal }), 'sync run').rows.map(normalizeSyncRun);
}

/* ---- nodes ---- */

/** C-EGRESS: one keyset page of the nodes of an airport. */
export async function listAirportNodes(
  airportId: string, query: AirportNodesQuery = {}, signal?: AbortSignal,
): Promise<AirportNodesPage> {
  const path = `/airports/${enc(airportId)}/nodes${buildNodesQuery(query)}`;
  const page = listOf(await adminRequest(path, { signal }), 'egress node');
  return { data: page.rows.map(normalizeNode), nextCursor: page.nextCursor };
}

/** C-EGRESS: the ids of every node matching the current filter ("select all M"). */
export async function listAirportNodeIds(
  airportId: string, query: AirportNodesQuery = {}, signal?: AbortSignal,
): Promise<AirportNodeIdsPayload> {
  // The ids endpoint is global (`/api/admin/nodes/ids`), scoped by `airportId`: an airport
  // sub-path for it does not exist.
  const path = `/nodes/ids${buildNodesQuery({ ...query, airportId })}`;
  const data = objectOf(dataOf(await adminRequest(path, { signal }), 'node ids'), 'node ids');
  const ids = Array.isArray(data.ids) ? data.ids : [];
  return {
    ids: ids.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0),
    total: readCount(data.total), truncated: data.truncated === true,
  };
}

/** C-EGRESS: one node, for the detail dialog. */
export async function getAirportNode(
  nodeId: string, signal?: AbortSignal,
): Promise<AirportNodePublic> {
  const payload = await adminRequest(`/nodes/${enc(nodeId)}`, { signal });
  return normalizeNode(dataOf(payload, 'egress node'));
}

/** C-EGRESS: add a node by hand (201); `source` comes back as `manual`. */
export async function createAirportNode(
  airportId: string, input: CreateNodePayload, signal?: AbortSignal,
): Promise<AirportNodePublic> {
  const path = `/airports/${enc(airportId)}/nodes`;
  const payload = await adminRequest(path, { method: 'POST', body: input, signal });
  return normalizeNode(dataOf(payload, 'egress node'));
}

/** C-EGRESS: the editable half of a node (name, on/off, note, order). */
export async function updateAirportNode(
  nodeId: string, patch: UpdateNodePayload, signal?: AbortSignal,
): Promise<AirportNodePublic> {
  const payload = await adminRequest(`/nodes/${enc(nodeId)}`, {
    method: 'PATCH', body: patch, signal,
  });
  return normalizeNode(dataOf(payload, 'egress node'));
}

/** C-EGRESS: delete one node (204, idempotent). */
export async function deleteAirportNode(nodeId: string, signal?: AbortSignal): Promise<void> {
  await adminRequest(`/nodes/${enc(nodeId)}`, { method: 'DELETE', signal });
}

/** C-EGRESS: probe one node; a second in-flight test answers 409 with its own sentence. */
export async function testAirportNode(
  nodeId: string, signal?: AbortSignal,
): Promise<AirportNodeProbe> {
  const payload = await adminRequest(`/nodes/${enc(nodeId)}/test`, { method: 'POST', signal });
  return normalizeNodeProbe(dataOf(payload, 'node test'));
}

/** C-EGRESS: test a whole airport; answers a summary with the per-node results. */
export async function testAirport(
  airportId: string, options: AirportTestOptions = {}, signal?: AbortSignal,
): Promise<AirportTestSummary> {
  const path = `/airports/${enc(airportId)}/test`;
  const payload = await adminRequest(path, { method: 'POST', body: options, signal });
  return normalizeTestSummary(dataOf(payload, 'node test summary'));
}

/** C-EGRESS: enable, disable or delete up to 500 nodes in one request. */
export async function bulkAirportNodes(
  input: BulkNodesInput, signal?: AbortSignal,
): Promise<BulkNodesResult> {
  const payload = await adminRequest('/nodes/bulk', { method: 'POST', body: input, signal });
  return { affected: readCount(objectOf(dataOf(payload, 'bulk nodes'), 'bulk nodes').affected) };
}

/* ---- engines and provider bindings ---- */

/** C-EGRESS: which engine runs, whether the core is up, and which lanes it holds. */
export async function getEgressStatus(signal?: AbortSignal): Promise<EgressStatusPayload> {
  const payload = await adminRequest('/egress/status', { signal });
  return normalizeEgressStatus(dataOf(payload, 'egress status'));
}

/** C-EGRESS: restart the core engine (409 when the core is not enabled). */
export async function restartEgressCore(
  reason?: string, signal?: AbortSignal,
): Promise<EgressStatusPayload> {
  const body = reason === undefined ? {} : { reason };
  const payload = await adminRequest('/egress/restart', { method: 'POST', body, signal });
  return normalizeEgressStatus(dataOf(payload, 'egress status'));
}

/** C-EGRESS: how one provider leaves the building. */
export async function getProviderEgress(
  providerId: string, signal?: AbortSignal,
): Promise<ProviderEgressPublic> {
  const path = `/providers/${enc(providerId)}/egress`;
  return normalizeProviderEgress(dataOf(await adminRequest(path, { signal }), 'egress binding'));
}

/** C-EGRESS: bind a provider to `direct` or to a pool of airports. */
export async function putProviderEgress(
  providerId: string, input: ProviderEgressInput, signal?: AbortSignal,
): Promise<ProviderEgressPublic> {
  const path = `/providers/${enc(providerId)}/egress`;
  const payload = await adminRequest(path, { method: 'PUT', body: input, signal });
  return normalizeProviderEgress(dataOf(payload, 'egress binding'));
}

/** C-EGRESS: what the relay would try for this provider right now (no side effects). */
export async function previewEgress(
  airportId: string, providerId: string, signal?: AbortSignal,
): Promise<EgressPlanPreview> {
  const query = new URLSearchParams({ providerId });
  const path = `/airports/${enc(airportId)}/egress-preview?${query.toString()}`;
  return normalizePreview(dataOf(await adminRequest(path, { signal }), 'egress preview'));
}
