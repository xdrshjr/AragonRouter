/**
 * C-EGRESS: console-side transcriptions of the airport egress pool contract.
 *
 * Split out of `./types` when that file crossed the project's 1000-line ceiling. Same rules
 * apply here: these are transcriptions of the published admin DTOs, and the console never
 * imports `src/lib`, not even the dependency-free `src/lib/egress/types.ts`.
 */

/* C-EGRESS - the airport egress pool ("which socket does an upstream call     */
/* leave from"), plus the payloads the console sends.                          */
/*                                                                             */
/* Same rule as everywhere else in this file: a transcription of the published */
/* admin contract. The console never imports `src/lib`, not even the           */
/* dependency-free `src/lib/egress/types.ts`.                                  */
/* -------------------------------------------------------------------------- */

/** C-EGRESS: who builds the tunnel - the built-in dialer or the optional core. */
export type EgressEngine = 'builtin' | 'core';

/** C-EGRESS: every engine, in the order the console offers them. */
export const EGRESS_ENGINES: readonly EgressEngine[] = ['builtin', 'core'];

/**
 * C-EGRESS: health of one node.
 *
 * `unsupported` is not a fault: the running engine cannot dial that protocol (a `vless`
 * node without the core), so it is excluded from rotation instead of being retried into a
 * pile of failures. That distinction is why the badge carries a word and not just a colour.
 */
export type NodeHealth = 'unknown' | 'ok' | 'degraded' | 'failing' | 'unsupported';

/** C-EGRESS: every health value, in the order the health filter offers them. */
export const NODE_HEALTHS: readonly NodeHealth[] = [
  'unknown',
  'ok',
  'degraded',
  'failing',
  'unsupported',
];

/** Runtime guard for a health value read off the wire. */
export function isNodeHealth(value: unknown): value is NodeHealth {
  return typeof value === 'string' && (NODE_HEALTHS as readonly string[]).includes(value);
}

/** C-EGRESS: the health values the `Unhealthy` shortcut means. */
export const UNHEALTHY_NODE_HEALTHS: readonly NodeHealth[] = ['degraded', 'failing'];

/** C-EGRESS: how one airport spreads its nodes over successive upstream calls. */
export type NodeStrategy = 'failover' | 'round-robin' | 'random';

/** C-EGRESS: every strategy, in the order the console offers them. */
export const NODE_STRATEGIES: readonly NodeStrategy[] = ['failover', 'round-robin', 'random'];

/** Runtime guard for a strategy read off the wire. */
export function isNodeStrategy(value: unknown): value is NodeStrategy {
  return typeof value === 'string' && (NODE_STRATEGIES as readonly string[]).includes(value);
}

/** C-EGRESS: protocols a subscription can carry. */
export type AirportProtocol =
  | 'vless'
  | 'vmess'
  | 'trojan'
  | 'ss'
  | 'hysteria2'
  | 'tuic'
  | 'socks5'
  | 'http';

/** C-EGRESS: every protocol, in the order the protocol filter offers them. */
export const AIRPORT_PROTOCOLS: readonly AirportProtocol[] = [
  'vless',
  'vmess',
  'trojan',
  'ss',
  'hysteria2',
  'tuic',
  'socks5',
  'http',
];

/** Runtime guard for a protocol read off the wire or pasted by an operator. */
export function isAirportProtocol(value: unknown): value is AirportProtocol {
  return typeof value === 'string' && (AIRPORT_PROTOCOLS as readonly string[]).includes(value);
}

/** C-EGRESS: the protocols the built-in engine can dial; everything else needs the core. */
export const BUILTIN_AIRPORT_PROTOCOLS: readonly AirportProtocol[] = ['socks5', 'http'];

/** C-EGRESS: straight from the server IP, or through an airport pool. */
export type EgressMode = 'direct' | 'airport';

/** C-EGRESS: every mode, in the order the binding dialog offers them. */
export const EGRESS_MODES: readonly EgressMode[] = ['direct', 'airport'];

/** Runtime guard for a mode read off the wire. */
export function isEgressMode(value: unknown): value is EgressMode {
  return value === 'direct' || value === 'airport';
}

/** C-EGRESS: why a candidate was left out of an egress plan; counted, never dropped. */
export type EgressExclusionReason =
  | 'node_disabled'
  | 'airport_disabled'
  | 'protocol_unsupported'
  | 'core_unavailable'
  | 'no_nodes'
  | 'pinned_node_missing'
  | 'direct_fallback';

/** C-EGRESS: every exclusion reason the console can label. */
export const EGRESS_EXCLUSION_REASONS: readonly EgressExclusionReason[] = [
  'node_disabled',
  'airport_disabled',
  'protocol_unsupported',
  'core_unavailable',
  'no_nodes',
  'pinned_node_missing',
  'direct_fallback',
];

/** Runtime guard for an exclusion reason read off the wire. */
export function isEgressExclusionReason(value: unknown): value is EgressExclusionReason {
  return (
    typeof value === 'string' &&
    (EGRESS_EXCLUSION_REASONS as readonly string[]).includes(value)
  );
}

/** C-EGRESS: the sync outcome stored on an airport and on a run. */
export type AirportSyncStatus = 'ok' | 'failed' | 'partial';

/** C-EGRESS: traffic counters a subscription advertises in `subscription-userinfo`. */
export interface AirportTrafficSnapshot {
  uploadBytes: number | null;
  downloadBytes: number | null;
  totalBytes: number | null;
}

/** C-EGRESS: node counters of one airport, computed in one query by the server. */
export interface AirportHealthSummary {
  nodes: number;
  healthy: number;
  degraded: number;
  failing: number;
  unsupported: number;
  cooling: number;
}

/** C-EGRESS: one airport (a subscription) as the console lists it. */
export interface AirportPublic {
  id: string;
  name: string;
  enabled: boolean;
  autoSync: boolean;
  syncIntervalMin: number;
  /** `https://host/path?token=[redacted]` - the plaintext URL never leaves the server. */
  subscriptionUrlHint: string;
  lastSyncAt: string | null;
  lastSyncStatus: AirportSyncStatus | null;
  lastSyncError: string | null;
  traffic: AirportTrafficSnapshot | null;
  expiresAt: string | null;
  nodeCount: number;
  summary: AirportHealthSummary;
  createdAt: string;
  updatedAt: string;
}

/** C-EGRESS: one dialable node; the credential appears only as a mask. */
export interface AirportNodePublic {
  id: string;
  airportId: string;
  airportName: string;
  name: string;
  groupName: string | null;
  protocol: AirportProtocol;
  server: string;
  port: number;
  transport: string | null;
  security: string | null;
  sni: string | null;
  /** Masked tail of the credential, never the value. */
  credentialHint: string | null;
  /** Whitelisted transport parameters; never contains a credential. */
  params: Record<string, string> | null;
  /** Name inside the core configuration, for core-dialed nodes only. */
  coreName: string | null;
  engine: EgressEngine | 'unsupported';
  source: 'subscription' | 'manual';
  enabled: boolean;
  position: number;
  health: NodeHealth;
  consecutiveFailures: number;
  cooldownUntil: string | null;
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  missingSince: string | null;
  createdAt: string;
  updatedAt: string;
}

/** C-EGRESS: one subscription sync run (a dry run leaves a row too - that is the point). */
export interface AirportSyncRun {
  id: string;
  airportId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | AirportSyncStatus;
  mode: 'dry-run' | 'apply';
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  error: string | null;
  actor: string;
}

/** C-EGRESS: what one sync did to one node. */
export interface AirportSyncReportNode {
  fingerprint: string;
  name: string;
  action: 'add' | 'update' | 'remove' | 'keep' | 'skip';
  reason?: string;
}

/** C-EGRESS: `POST /api/admin/airports/[id]/sync` - the report of one run. */
export interface AirportSyncReport {
  runId: string;
  status: AirportSyncStatus;
  /** True when nothing was written to the node table (the API ran a preview). */
  dryRun: boolean;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  /** Entries a cleaner name replaced: imported, but not under the banner's name. */
  replaced?: number;
  nodes: AirportSyncReportNode[];
  /** `expiresAt` is epoch ms; the report dialog formats it like every other timestamp. */
  userinfo: (AirportTrafficSnapshot & { expiresAt: number | null }) | null;
  format: string | null;
  error: string | null;
  durationMs: number;
}

/** C-EGRESS: the outcome of one node test. */
export interface AirportNodeTestResult {
  nodeId: string;
  name: string;
  ok: boolean;
  latencyMs: number;
  health: NodeHealth;
  message: string;
  checkedAt: string;
}

/** C-EGRESS: `POST /api/admin/airports/[id]/test` - the summary of one batch. */
export interface AirportTestSummary {
  tested: number;
  ok: number;
  failed: number;
  skipped: number;
  truncated: boolean;
  pending: number;
  durationMs: number;
  results: AirportNodeTestResult[];
}

/** C-EGRESS: one airport bound to a provider, with its health counters. */
export interface ProviderEgressAirport {
  id: string;
  name: string;
  position: number;
  nodeCount: number;
  healthy: number;
}

/** C-EGRESS: how one provider leaves the building. */
export interface ProviderEgressPublic {
  providerId: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  airports: ProviderEgressAirport[];
  pinnedNodeId: string | null;
  pinnedNodeName: string | null;
  allowDirectFallback: boolean;
  updatedAt: string;
}

/** C-EGRESS: one lane of the core engine (a local port bound to a node group). */
export interface EgressCoreLane {
  index: number;
  port: number;
  group: string;
  nodeId: string | null;
}

/** C-EGRESS: the state of the optional core engine. */
export interface EgressCoreStatus {
  enabled: boolean;
  running: boolean;
  version: string | null;
  binPath: string | null;
  pid: number | null;
  startedAt: string | null;
  restarts: number;
  lastError: string | null;
  lanes: EgressCoreLane[];
}

/** C-EGRESS: `GET /api/admin/egress/status` - what the engine card shows. */
export interface EgressStatusPayload {
  engine: EgressEngine;
  core: EgressCoreStatus;
  builtin: { protocols: string[] };
  probe: { url: string; timeoutMs: number };
  nodes: { total: number; supported: number; unsupported: number };
}

/** C-EGRESS: one row of the dry-run egress plan. */
export interface EgressPreviewNode {
  nodeId: string;
  name: string;
  airport: string;
  health: NodeHealth;
  latencyMs: number | null;
  engine: EgressEngine;
}

/** C-EGRESS: `GET /api/admin/airports/[id]/egress-preview` - zero side effects. */
export interface EgressPlanPreview {
  providerId: string;
  mode: EgressMode;
  strategy: NodeStrategy;
  ordered: EgressPreviewNode[];
  excluded: Partial<Record<EgressExclusionReason, number>>;
  allowDirectFallback: boolean;
  pinnedNodeId: string | null;
  pinnedMissing: boolean;
}

/* ---- C-EGRESS payloads the console sends ---- */

/** C-EGRESS: `POST /api/admin/airports` body. */
export interface CreateAirportPayload {
  name: string;
  subscriptionUrl: string;
  autoSync?: boolean;
  syncIntervalMin?: number;
  enabled?: boolean;
  /** Import the subscription right away and return the report with the airport. */
  syncNow?: boolean;
}

/**
 * C-EGRESS: `PATCH /api/admin/airports/[id]` body.
 *
 * Omitting `subscriptionUrl` keeps the stored one, which is why the edit dialog leaves the
 * field blank instead of pre-filling the (redacted) hint.
 */
export interface UpdateAirportPayload {
  name?: string;
  subscriptionUrl?: string;
  enabled?: boolean;
  autoSync?: boolean;
  syncIntervalMin?: number;
}

/** C-EGRESS: the create answer - the airport and, with `syncNow`, its first report. */
export interface CreateAirportResult {
  airport: AirportPublic;
  sync?: AirportSyncReport;
}

/** C-EGRESS: `POST /api/admin/airports/[id]/nodes` body (a hand-added node). */
export interface CreateNodePayload {
  name: string;
  protocol: AirportProtocol;
  server: string;
  port: number;
  credential?: string;
  params?: Record<string, string>;
  transport?: string | null;
  security?: string | null;
  sni?: string | null;
  enabled?: boolean;
}

/** C-EGRESS: `PATCH /api/admin/nodes/[nodeId]` body - the editable half of a node. */
export interface UpdateNodePayload {
  name?: string;
  enabled?: boolean;
  note?: string | null;
  position?: number;
}

/** C-EGRESS: `PUT /api/admin/providers/[id]/egress` body. */
export interface ProviderEgressInput {
  mode: EgressMode;
  strategy?: NodeStrategy;
  airportIds?: string[];
  pinnedNodeId?: string | null;
  allowDirectFallback?: boolean;
}

/** C-EGRESS: the bulk verbs of `POST /api/admin/nodes/bulk`. */
export type BulkNodeAction = 'enable' | 'disable' | 'delete';

/** C-EGRESS: `POST /api/admin/nodes/bulk` body (`ids` is capped at 500 by the server). */
export interface BulkNodesInput {
  action: BulkNodeAction;
  ids: string[];
}

/** C-EGRESS: `POST /api/admin/nodes/bulk` answer. */
export interface BulkNodesResult {
  affected: number;
}

/** C-EGRESS: `GET /api/admin/nodes/ids` answer - "select all M matching". */
export interface AirportNodeIdsPayload {
  ids: string[];
  total: number;
  truncated: boolean;
}

/** C-EGRESS: one keyset page of nodes. */
export interface AirportNodesPage {
  data: AirportNodePublic[];
  nextCursor: string | null;
}

/**
 * C-EGRESS: the node filter as the console passes it.
 *
 * Empty strings mean "any" and are left out of the URL, so the server's own default applies
 * instead of a filter the operator never asked for. `onlyUnhealthy` is the server's
 * `health IN (degraded, failing)` shortcut, sent as `onlyUnhealthy=1`: the endpoint filters on
 * it, so the page and "Select all M nodes" always agree on the same rows.
 */
export interface AirportNodesQuery {
  airportId?: string;
  search?: string;
  health?: NodeHealth | '';
  protocol?: AirportProtocol | '';
  enabled?: boolean;
  onlyUnhealthy?: boolean;
  limit?: number;
  cursor?: string | null;
}

/** C-EGRESS: `GET /api/admin/airports` query. */
export interface AirportListQuery {
  search?: string;
  enabled?: boolean;
  limit?: number;
  cursor?: string | null;
}
