import {
  EGRESS_ENGINES, isAirportProtocol, isEgressExclusionReason, isEgressMode, isNodeHealth,
  isNodeStrategy, type AirportNodePublic, type AirportNodeTestResult, type AirportPublic,
  type AirportSyncReport, type AirportSyncReportNode, type AirportSyncRun,
  type AirportTestSummary, type EgressEngine, type EgressPlanPreview, type EgressStatusPayload,
  type NodeHealth, type NodeStrategy, type ProviderEgressPublic,
} from '@/components/console/types';
import {
  protocolShapeError, readCount, readIdentifier, readOptionalCount, readOptionalText,
} from './shapes';

/**
 * C-EGRESS wire shapes: the response readers and one normaliser per DTO.
 *
 * Split from `./airports` (the endpoints) so the scope stays two readable files instead of
 * one 500-line mapper. Nothing here performs a request: an unaddressable payload is a
 * protocol fault (`id`/`name` missing), everything presentational falls back, exactly like
 * `./routes` does for the route console.
 */

/* ---- primitive readers ---- */

/** One object, or a protocol fault naming the shape. */
export function objectOf(raw: unknown, what: string): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object') throw protocolShapeError(what);
  return raw as Record<string, unknown>;
}

/** `{data}` of a success envelope. */
export function dataOf(payload: unknown, what: string): unknown {
  if (payload === null || typeof payload !== 'object' || !('data' in payload)) {
    throw protocolShapeError(what);
  }
  return (payload as { data: unknown }).data;
}

/** `{data, nextCursor}` of a list envelope. */
export function listOf(
  payload: unknown,
  what: string,
): { rows: unknown[]; nextCursor: string | null } {
  const data = dataOf(payload, what);
  if (!Array.isArray(data)) throw protocolShapeError(what);
  const next = (payload as { nextCursor?: unknown }).nextCursor;
  return { rows: data, nextCursor: typeof next === 'string' && next.length > 0 ? next : null };
}

/** A health value the badge can label. */
function healthOf(value: unknown): NodeHealth {
  if (!isNodeHealth(value)) throw protocolShapeError('node health');
  return value;
}

/** An engine a node or the status card can name. */
function engineOf(value: unknown): EgressEngine | 'unsupported' {
  if (value === 'unsupported') return value;
  if (EGRESS_ENGINES.includes(value as EgressEngine)) return value as EgressEngine;
  throw protocolShapeError('egress engine');
}

/** A strategy the picker can render. */
function strategyOf(value: unknown): NodeStrategy {
  if (!isNodeStrategy(value)) throw protocolShapeError('egress strategy');
  return value;
}

/** One sync outcome, or `null` when the value is not a published one. */
function syncStatusOf(value: unknown): 'ok' | 'failed' | 'partial' | null {
  return value === 'ok' || value === 'failed' || value === 'partial' ? value : null;
}

/** The traffic counters a subscription advertised; `null` when it sent none. */
function trafficOf(
  raw: unknown,
): { uploadBytes: number | null; downloadBytes: number | null; totalBytes: number | null } | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  return {
    uploadBytes: readOptionalCount(record.uploadBytes),
    downloadBytes: readOptionalCount(record.downloadBytes),
    totalBytes: readOptionalCount(record.totalBytes),
  };
}

/* ---- normalisers ---- */

/** One airport; `id`/`name` are mandatory, every counter falls back to zero. */
export function normalizeAirport(raw: unknown): AirportPublic {
  const record = objectOf(raw, 'airport');
  const summary = record.summary;
  const counts = (summary !== null && typeof summary === 'object' ? summary : {}) as Record<
    string,
    unknown
  >;
  return {
    id: readIdentifier(record.id, 'airport'), name: readIdentifier(record.name, 'airport'),
    enabled: record.enabled === true, autoSync: record.autoSync === true,
    syncIntervalMin: readCount(record.syncIntervalMin),
    subscriptionUrlHint: readOptionalText(record.subscriptionUrlHint) ?? '',
    lastSyncAt: readOptionalText(record.lastSyncAt),
    lastSyncStatus: syncStatusOf(record.lastSyncStatus),
    lastSyncError: readOptionalText(record.lastSyncError), traffic: trafficOf(record.traffic),
    expiresAt: readOptionalText(record.expiresAt), nodeCount: readCount(record.nodeCount),
    summary: {
      nodes: readCount(counts.nodes), healthy: readCount(counts.healthy),
      degraded: readCount(counts.degraded), failing: readCount(counts.failing),
      unsupported: readCount(counts.unsupported), cooling: readCount(counts.cooling),
    },
    createdAt: readOptionalText(record.createdAt) ?? '',
    updatedAt: readOptionalText(record.updatedAt) ?? '',
  };
}

/** One node; a protocol outside the published list is a protocol fault. */
export function normalizeNode(raw: unknown): AirportNodePublic {
  const record = objectOf(raw, 'egress node');
  const protocol = record.protocol;
  if (!isAirportProtocol(protocol)) throw protocolShapeError('egress node');
  const params = record.params;
  return {
    id: readIdentifier(record.id, 'egress node'),
    airportId: readIdentifier(record.airportId, 'egress node'),
    airportName: readOptionalText(record.airportName) ?? '',
    name: readIdentifier(record.name, 'egress node'), groupName: readOptionalText(record.groupName),
    protocol, server: readIdentifier(record.server, 'egress node'), port: readCount(record.port),
    transport: readOptionalText(record.transport), security: readOptionalText(record.security),
    sni: readOptionalText(record.sni), credentialHint: readOptionalText(record.credentialHint),
    params: params !== null && typeof params === 'object'
      ? (params as Record<string, string>)
      : null,
    coreName: readOptionalText(record.coreName), engine: engineOf(record.engine),
    source: record.source === 'manual' ? 'manual' : 'subscription',
    enabled: record.enabled === true, position: readCount(record.position),
    health: healthOf(record.health), consecutiveFailures: readCount(record.consecutiveFailures),
    cooldownUntil: readOptionalText(record.cooldownUntil),
    lastLatencyMs: readOptionalCount(record.lastLatencyMs),
    lastCheckedAt: readOptionalText(record.lastCheckedAt), lastOkAt: readOptionalText(record.lastOkAt),
    lastError: readOptionalText(record.lastError), missingSince: readOptionalText(record.missingSince),
    createdAt: readOptionalText(record.createdAt) ?? '',
    updatedAt: readOptionalText(record.updatedAt) ?? '',
  };
}

const REPORT_ACTIONS: readonly AirportSyncReportNode['action'][] = [
  'add', 'update', 'remove', 'keep', 'skip',
];

/** One line of a sync report; a row nobody can label is dropped. */
function normalizeReportNode(raw: unknown): AirportSyncReportNode | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const action = REPORT_ACTIONS.find((candidate) => candidate === record.action);
  if (action === undefined) return null;
  return {
    fingerprint: readOptionalText(record.fingerprint) ?? '', action,
    name: readOptionalText(record.name) ?? '', reason: readOptionalText(record.reason) ?? undefined,
  };
}

/** A sync report; `runId` and `status` are the two fields the dialog titles itself on. */
export function normalizeSyncReport(raw: unknown): AirportSyncReport {
  const record = objectOf(raw, 'sync report');
  const status = syncStatusOf(record.status);
  if (status === null) throw protocolShapeError('sync report');
  const nodes = Array.isArray(record.nodes) ? record.nodes : [];
  const info = record.userinfo;
  const snapshot = info !== null && typeof info === 'object' ? info : null;
  const traffic = snapshot === null ? null : trafficOf(snapshot);
  return {
    runId: readIdentifier(record.runId, 'sync report'), status, dryRun: record.dryRun === true,
    added: readCount(record.added), updated: readCount(record.updated),
    removed: readCount(record.removed), unchanged: readCount(record.unchanged),
    skipped: readCount(record.skipped),
    replaced: readCount(record.replaced),
    nodes: nodes
      .map(normalizeReportNode)
      .filter((entry): entry is AirportSyncReportNode => entry !== null),
    // Epoch ms on the wire (P1-8): reading it as text silently dropped every expiry.
    userinfo: traffic === null
      ? null
      : { ...traffic, expiresAt: readOptionalCount((snapshot as Record<string, unknown>).expiresAt) },
    format: readOptionalText(record.format), error: readOptionalText(record.error),
    durationMs: readCount(record.durationMs),
  };
}

/** One stored run of the sync history. */
export function normalizeSyncRun(raw: unknown): AirportSyncRun {
  const record = objectOf(raw, 'sync run');
  return {
    id: readIdentifier(record.id, 'sync run'), airportId: readIdentifier(record.airportId, 'sync run'),
    startedAt: readOptionalText(record.startedAt) ?? '',
    finishedAt: readOptionalText(record.finishedAt),
    status: record.status === 'running' ? 'running' : syncStatusOf(record.status) ?? 'failed',
    mode: record.mode === 'dry-run' ? 'dry-run' : 'apply',
    added: readCount(record.added), updated: readCount(record.updated),
    removed: readCount(record.removed), unchanged: readCount(record.unchanged),
    skipped: readCount(record.skipped), error: readOptionalText(record.error),
    actor: readOptionalText(record.actor) ?? '',
  };
}

/** The answer of one node test (`nodeId`/`name` only exist in the batch endpoint). */
export interface AirportNodeProbe {
  ok: boolean;
  latencyMs: number;
  health: NodeHealth;
  message: string;
  checkedAt: string;
}

/** One node probe result. */
export function normalizeNodeProbe(raw: unknown): AirportNodeProbe {
  const record = objectOf(raw, 'node test');
  return {
    ok: record.ok === true, latencyMs: readCount(record.latencyMs), health: healthOf(record.health),
    message: readOptionalText(record.message) ?? '',
    checkedAt: readOptionalText(record.checkedAt) ?? '',
  };
}

/** The summary of one batch test (`truncated` + `pending` are the time budget's answer). */
export function normalizeTestSummary(raw: unknown): AirportTestSummary {
  const record = objectOf(raw, 'node test summary');
  const results = Array.isArray(record.results) ? record.results : [];
  return {
    tested: readCount(record.tested), ok: readCount(record.ok), failed: readCount(record.failed),
    skipped: readCount(record.skipped), truncated: record.truncated === true,
    pending: readCount(record.pending), durationMs: readCount(record.durationMs),
    results: results.map((entry): AirportNodeTestResult => {
      const node = objectOf(entry, 'node test');
      return {
        nodeId: readIdentifier(node.nodeId, 'node test'),
        name: readOptionalText(node.name) ?? '',
        ...normalizeNodeProbe(node),
      };
    }),
  };
}

/** How one provider leaves the building. */
export function normalizeProviderEgress(raw: unknown): ProviderEgressPublic {
  const record = objectOf(raw, 'egress binding');
  if (!isEgressMode(record.mode)) throw protocolShapeError('egress binding');
  const airports = Array.isArray(record.airports) ? record.airports : [];
  return {
    providerId: readIdentifier(record.providerId, 'egress binding'), mode: record.mode,
    strategy: strategyOf(record.strategy),
    airports: airports.map((entry) => {
      const airport = objectOf(entry, 'egress binding');
      return {
        id: readIdentifier(airport.id, 'egress binding'),
        name: readOptionalText(airport.name) ?? '', position: readCount(airport.position),
        nodeCount: readCount(airport.nodeCount), healthy: readCount(airport.healthy),
      };
    }),
    pinnedNodeId: readOptionalText(record.pinnedNodeId),
    pinnedNodeName: readOptionalText(record.pinnedNodeName),
    allowDirectFallback: record.allowDirectFallback === true,
    updatedAt: readOptionalText(record.updatedAt) ?? '',
  };
}

/** The engine status card's whole payload. */
export function normalizeEgressStatus(raw: unknown): EgressStatusPayload {
  const record = objectOf(raw, 'egress status');
  const engine = engineOf(record.engine);
  if (engine === 'unsupported') throw protocolShapeError('egress status');
  const core = objectOf(record.core, 'egress status');
  const lanes = Array.isArray(core.lanes) ? core.lanes : [];
  const builtin = objectOf(record.builtin ?? {}, 'egress status');
  const probe = objectOf(record.probe ?? {}, 'egress status');
  const nodes = objectOf(record.nodes ?? {}, 'egress status');
  const protocols = Array.isArray(builtin.protocols) ? builtin.protocols : [];
  return {
    engine,
    core: {
      enabled: core.enabled === true, running: core.running === true,
      version: readOptionalText(core.version), binPath: readOptionalText(core.binPath),
      pid: readOptionalCount(core.pid), startedAt: readOptionalText(core.startedAt),
      restarts: readCount(core.restarts), lastError: readOptionalText(core.lastError),
      lanes: lanes.map((entry) => {
        const lane = objectOf(entry, 'egress lane');
        return {
          index: readCount(lane.index), port: readCount(lane.port),
          group: readOptionalText(lane.group) ?? '', nodeId: readOptionalText(lane.nodeId),
        };
      }),
    },
    builtin: { protocols: protocols.filter((entry): entry is string => typeof entry === 'string') },
    probe: { url: readOptionalText(probe.url) ?? '', timeoutMs: readCount(probe.timeoutMs) },
    nodes: {
      total: readCount(nodes.total), supported: readCount(nodes.supported),
      unsupported: readCount(nodes.unsupported),
    },
  };
}

/** What the relay would try right now through this provider's pool. */
export function normalizePreview(raw: unknown): EgressPlanPreview {
  const record = objectOf(raw, 'egress preview');
  if (!isEgressMode(record.mode)) throw protocolShapeError('egress preview');
  const ordered = Array.isArray(record.ordered) ? record.ordered : [];
  const excluded: EgressPlanPreview['excluded'] = {};
  const rawExcluded = record.excluded;
  if (rawExcluded !== null && typeof rawExcluded === 'object') {
    for (const [key, value] of Object.entries(rawExcluded as Record<string, unknown>)) {
      if (isEgressExclusionReason(key)) excluded[key] = readCount(value);
    }
  }
  return {
    providerId: readIdentifier(record.providerId, 'egress preview'), mode: record.mode,
    strategy: strategyOf(record.strategy),
    ordered: ordered.map((entry) => {
      const node = objectOf(entry, 'egress preview');
      const nodeEngine = engineOf(node.engine);
      if (nodeEngine === 'unsupported') throw protocolShapeError('egress preview');
      return {
        nodeId: readIdentifier(node.nodeId, 'egress preview'),
        name: readOptionalText(node.name) ?? '', airport: readOptionalText(node.airport) ?? '',
        health: healthOf(node.health), latencyMs: readOptionalCount(node.latencyMs),
        engine: nodeEngine,
      };
    }),
    excluded, allowDirectFallback: record.allowDirectFallback === true,
    pinnedNodeId: readOptionalText(record.pinnedNodeId), pinnedMissing: record.pinnedMissing === true,
  };
}
