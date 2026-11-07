import { newId, open, seal } from '@/lib/crypto';
import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { getAirportPruneMode } from '@/lib/env';
import { reloadCoreConfigAfterChange } from '@/lib/egress/core/process';
import { nodeFingerprint } from '@/lib/egress/subscribe/fingerprint';
import {
  fetchSubscription,
  type SubscriptionTransport,
  type SubscriptionUserInfo,
} from '@/lib/egress/subscribe/fetch';
import { parseSubscription, type ParsedNode } from '@/lib/egress/subscribe/parse';
import {
  AirportNotFoundError,
  openSubscriptionUrl,
  requireAirportRow,
  type AirportRow,
} from '@/lib/egress/airports/repository';
import { coreNameFor, maskCredential } from '@/lib/egress/nodes/validation';
import { nextNodePosition, type AirportNodeRow } from '@/lib/egress/nodes/repository';
import { invalidateNodeAgent } from '@/lib/egress/dialer/agent';

/**
 * One subscription sync: fetch, parse, diff, apply.
 *
 * The rules that make this safe rather than clever:
 *
 *  - **one sync per airport at a time** (process-wide lock): two parallel runs would both
 *    recompute `node_count` and interleave their inserts, and a second run adds nothing
 *    because the content is refetched anyway;
 *  - **all or nothing**: the node table is written inside one transaction, so a failure
 *    half-way cannot leave a subscription "half imported";
 *  - **`node_count` is recomputed**, never incremented, so it cannot drift;
 *  - **a dry run still leaves a run row**: "I clicked preview and nothing was recorded"
 *    makes an incident impossible to reconstruct.
 */

export interface SyncOptions {
  airportId: string;
  /** Who asked: a username or `patrol`. Stored on the run row. */
  actor: string;
  dryRun?: boolean;
  now?: number;
  /** Test seam; production fetches over `node:https` with the SSRF guard. */
  transport?: SubscriptionTransport;
}

export interface SyncReportNode {
  fingerprint: string;
  name: string;
  action: 'add' | 'update' | 'remove' | 'keep' | 'skip';
  reason?: string;
}

export interface SyncReport {
  runId: string;
  status: 'ok' | 'failed' | 'partial';
  dryRun: boolean;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  /** Entries a cleaner name replaced; they never reach `skipped`, so they are counted here. */
  replaced?: number;
  nodes: SyncReportNode[];
  userinfo: (SubscriptionUserInfo & { expiresAt: number | null }) | null;
  format: string | null;
  error: string | null;
  durationMs: number;
}

/** A sync for this airport is already running; the HTTP face maps this to 409. */
export class AirportSyncBusyError extends Error {
  constructor(airportId: string) {
    super(`a sync for this airport is already running`);
    this.name = 'AirportSyncBusyError';
    this.airportId = airportId;
  }

  readonly airportId: string;
}

const activeSyncs = new Set<string>();
const MAX_REPORT_NODES = 500;
/** A run stuck in `running` for longer than this was killed, not slow. */
export const STALE_SYNC_RUN_MS = 10 * 60_000;

/** True while a sync for `airportId` runs in this process. */
export function isSyncRunning(airportId: string): boolean {
  return activeSyncs.has(airportId);
}

function acquire(airportId: string): void {
  if (activeSyncs.has(airportId)) throw new AirportSyncBusyError(airportId);
  activeSyncs.add(airportId);
}

function release(airportId: string): void {
  activeSyncs.delete(airportId);
}

/** Keep one node per fingerprint, preferring the clean name over a plan banner. */
function dedupeParsed(nodes: readonly ParsedNode[]): {
  kept: KeptNode[];
  skipped: Array<{ fingerprint: string; name: string; reason: string }>;
  /** Entries a cleaner name pushed out: imported, just not under the banner's name (D-2). */
  replaced: number;
} {
  const byFingerprint = new Map<string, ParsedNode>();
  const skipped: Array<{ fingerprint: string; name: string; reason: string }> = [];
  let replaced = 0;
  for (const node of nodes) {
    const fingerprint = nodeFingerprint(node);
    const existing = byFingerprint.get(fingerprint);
    if (!existing) {
      byFingerprint.set(fingerprint, node);
      continue;
    }
    // Same endpoint twice: the informational one never wins, whatever its order.
    if (existing.informational && !node.informational) {
      byFingerprint.set(fingerprint, node);
      replaced += 1;
    } else skipped.push({ fingerprint, name: node.name, reason: 'duplicate endpoint' });
  }
  const kept: KeptNode[] = [];
  for (const [fingerprint, node] of byFingerprint) {
    if (node.informational) {
      skipped.push({ fingerprint, name: node.name, reason: 'informational entry' });
      continue;
    }
    kept.push({ node, fingerprint });
  }
  return { kept, skipped, replaced };
}

/** One parsed node plus the fingerprint that identifies its endpoint. */
interface KeptNode {
  node: ParsedNode;
  fingerprint: string;
}

interface ApplyInput {
  airport: AirportRow;
  kept: KeptNode[];
  now: number;
  /** Flow/expiry snapshot of the same response; written with the nodes, not after them. */
  userinfo: SubscriptionUserInfo | null;
  /** The run this write belongs to: stamped on the airport row in the same transaction. */
  runId: string;
}

interface ApplyResult {
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  report: SyncReportNode[];
  /** Nodes that no longer exist after the sync; their agents have to go too. */
  removedIds: string[];
}

function uniqueCoreName(base: string, airportId: string): string {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM airport_nodes WHERE core_name = ? AND airport_id <> ?',
    [base, airportId],
  );
  if (!row || Number(row.total) === 0) return base;
  return `${base}-${newId().slice(0, 4)}`;
}

/** The stored form of a parsed node's params: `null` when it has none, like the column. */
function paramsJson(node: ParsedNode): string | null {
  return Object.keys(node.params).length > 0 ? JSON.stringify(node.params) : null;
}

interface InsertInput {
  airport: AirportRow;
  entry: KeptNode;
  position: number;
  now: number;
}

function insertNode(input: InsertInput): void {
  const { airport, entry, position, now } = input;
  const { node, fingerprint } = entry;
  const coreName = uniqueCoreName(
    coreNameFor(airport.id, node.name, node.server, node.port),
    airport.id,
  );
  execute(
    `INSERT INTO airport_nodes
       (id, airport_id, name, group_name, protocol, server, port, transport, security, sni,
        credential_enc, credential_hint, params_json, core_name, fingerprint, source, note,
        enabled, position, health, consecutive_failures, success_count, failure_count,
        created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'subscription', NULL, 1, ?,
             'unknown', 0, 0, 0, ?, ?)`,
    [
      newId(),
      airport.id,
      node.name,
      node.protocol,
      node.server,
      node.port,
      node.transport,
      node.security,
      node.sni,
      node.credential === null ? null : seal(node.credential),
      maskCredential(node.credential),
      paramsJson(node),
      coreName,
      fingerprint,
      position,
      now,
      now,
    ],
  );
}

/** `enabled` is the operator's decision: a sync never flips it back on. */
function updateNode(row: AirportNodeRow, node: ParsedNode, now: number): void {
  execute(
    `UPDATE airport_nodes
        SET name = ?, transport = ?, security = ?, sni = ?, credential_enc = ?,
            credential_hint = ?, params_json = ?, missing_since = NULL, updated_at = ?
      WHERE id = ?`,
    [
      node.name,
      node.transport,
      node.security,
      node.sni,
      node.credential === null ? null : seal(node.credential),
      maskCredential(node.credential),
      paramsJson(node),
      now,
      row.id,
    ],
  );
}

interface MarkInput {
  airport: AirportRow;
  existing: AirportNodeRow[];
  presentFingerprints: Set<string>;
  now: number;
  /** Collects the ids of the nodes that disappear, so their agents can be dropped. */
  removedIds: string[];
}

/** Nodes the subscription no longer advertises: `mark` (disable) or `delete`. */
function pruneMissing(input: MarkInput): number {
  const mode = getAirportPruneMode();
  let removed = 0;
  for (const row of input.existing) {
    if (row.source !== 'subscription') continue;
    if (input.presentFingerprints.has(row.fingerprint)) continue;
    removed += 1;
    input.removedIds.push(row.id);
    if (mode === 'delete') {
      execute('DELETE FROM airport_nodes WHERE id = ?', [row.id]);
      continue;
    }
    execute(
      `UPDATE airport_nodes SET enabled = 0, missing_since = COALESCE(missing_since, ?), updated_at = ?
        WHERE id = ?`,
      [input.now, input.now, row.id],
    );
  }
  return removed;
}

function recomputeNodeCount(airportId: string): number {
  const row = queryOne<{ total: number }>(
    'SELECT COUNT(*) AS total FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  const total = row ? Number(row.total) : 0;
  execute('UPDATE airports SET node_count = ? WHERE id = ?', [total, airportId]);
  return total;
}

interface NodeDiff {
  added: Array<{ entry: KeptNode; position: number }>;
  updated: Array<{ row: AirportNodeRow; entry: KeptNode }>;
  removed: AirportNodeRow[];
  unchanged: number;
  /** The fingerprints the subscription advertises; every other subscription row disappears. */
  present: Set<string>;
  report: SyncReportNode[];
}

/**
 * What a sync would change, computed without writing a single row.
 *
 * Split out of {@link applyNodes} so that a dry run answers with the numbers it would apply.
 * "Preview, then Apply" is the only protection against a sync that rewrites and marks nodes
 * gone, and a preview that always answered `0 added / 0 removed` with an empty table
 * protected nothing (D-6 / C-2).
 *
 * @param existing every stored row of the airport, subscription and manual alike.
 * @param kept the nodes the subscription advertises, already deduplicated.
 * @param startPosition `position` of the first added node; only additions consume it.
 */
function diffNodes(
  existing: readonly AirportNodeRow[],
  kept: readonly KeptNode[],
  startPosition: number,
): NodeDiff {
  const byFingerprint = new Map(existing.map((row) => [row.fingerprint, row]));
  const diff: NodeDiff = {
    added: [],
    updated: [],
    removed: [],
    unchanged: 0,
    present: new Set(),
    report: [],
  };
  let position = startPosition;
  for (const entry of kept) {
    diff.present.add(entry.fingerprint);
    const row = byFingerprint.get(entry.fingerprint);
    if (!row) {
      diff.added.push({ entry, position });
      position += 1;
      diff.report.push({ fingerprint: entry.fingerprint, name: entry.node.name, action: 'add' });
      continue;
    }
    const changed =
      row.name !== entry.node.name ||
      row.params_json !== paramsJson(entry.node) ||
      row.missing_since !== null;
    if (!changed) {
      diff.unchanged += 1;
      if (diff.report.length < MAX_REPORT_NODES) {
        diff.report.push({ fingerprint: entry.fingerprint, name: entry.node.name, action: 'keep' });
      }
      continue;
    }
    diff.updated.push({ row, entry });
    diff.report.push({ fingerprint: entry.fingerprint, name: entry.node.name, action: 'update' });
  }
  for (const row of existing) {
    // Manual nodes are never pruned: they exist nowhere in the subscription to come back.
    if (row.source !== 'subscription' || diff.present.has(row.fingerprint)) continue;
    diff.removed.push(row);
    if (diff.report.length < MAX_REPORT_NODES) {
      diff.report.push({ fingerprint: row.fingerprint, name: row.name, action: 'remove' });
    }
  }
  return diff;
}

/** The diff of a dry run: the same numbers `applyNodes()` would report, nothing written. */
function previewNodes(
  airportId: string,
  kept: readonly KeptNode[],
): Omit<ApplyResult, 'removedIds'> {
  const existing = queryAll<AirportNodeRow>(
    'SELECT * FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  const diff = diffNodes(existing, kept, nextNodePosition(airportId));
  return {
    added: diff.added.length,
    updated: diff.updated.length,
    removed: diff.removed.length,
    unchanged: diff.unchanged,
    report: diff.report,
  };
}

function applyNodes(input: ApplyInput): ApplyResult {
  return withTransaction(() => {
    const removedIds: string[] = [];
    const existing = queryAll<AirportNodeRow>(
      'SELECT * FROM airport_nodes WHERE airport_id = ?',
      [input.airport.id],
    );
    const diff = diffNodes(existing, input.kept, nextNodePosition(input.airport.id));
    for (const item of diff.added) {
      insertNode({
        airport: input.airport,
        entry: item.entry,
        position: item.position,
        now: input.now,
      });
    }
    for (const item of diff.updated) updateNode(item.row, item.entry.node, input.now);
    const removed = pruneMissing({
      airport: input.airport,
      existing,
      presentFingerprints: diff.present,
      now: input.now,
      removedIds,
    });
    recomputeNodeCount(input.airport.id);
    // The flow/expiry snapshot is subscription data, so it commits with the nodes: writing it
    // afterwards could leave a rewritten node table behind on a failure (all-or-nothing).
    writeTraffic(input.airport.id, input.userinfo, input.now);
    return {
      added: diff.added.length,
      updated: diff.updated.length,
      removed,
      unchanged: diff.unchanged,
      report: diff.report,
      removedIds,
    };
  });
}

/**
 * Drop the cached agents of one airport's nodes.
 *
 * Deliberately per node: {@link resetNodeAgents} would destroy the agents *and* the sockets
 * still carrying streaming responses, so a background sync would cut every answer in flight.
 */
function invalidateAirportAgents(airportId: string, removedIds: readonly string[]): void {
  const rows = queryAll<{ id: string }>(
    'SELECT id FROM airport_nodes WHERE airport_id = ?',
    [airportId],
  );
  for (const row of rows) invalidateNodeAgent(row.id);
  // Rows deleted by the sync are already gone from the table, so their ids come along.
  for (const id of removedIds) invalidateNodeAgent(id);
}

function startRun(airportId: string, mode: 'dry-run' | 'apply', actor: string, now: number): string {
  const id = newId();
  execute(
    `INSERT INTO airport_sync_runs (id, airport_id, started_at, finished_at, status, mode,
       added, updated, removed, unchanged, skipped, error, actor)
     VALUES (?, ?, ?, NULL, 'running', ?, 0, 0, 0, 0, 0, NULL, ?)`,
    [id, airportId, now, mode, actor],
  );
  return id;
}

interface FinishInput {
  runId: string;
  airportId: string;
  report: SyncReport;
  mode: 'dry-run' | 'apply';
  now: number;
}

function finishRun(input: FinishInput): void {
  const { report } = input;
  execute(
    `UPDATE airport_sync_runs
        SET finished_at = ?, status = ?, added = ?, updated = ?, removed = ?, unchanged = ?,
            skipped = ?, error = ?
      WHERE id = ?`,
    [
      input.now,
      report.status,
      report.added,
      report.updated,
      report.removed,
      report.unchanged,
      report.skipped,
      report.error,
      input.runId,
    ],
  );
  if (input.mode === 'dry-run') return;
  execute(
    `UPDATE airports
        SET last_sync_at = ?, last_sync_status = ?, last_sync_error = ?, last_sync_run_id = ?,
            updated_at = ?
      WHERE id = ?`,
    [input.now, report.status, report.error, input.runId, input.now, input.airportId],
  );
}

function writeTraffic(airportId: string, userinfo: SubscriptionUserInfo | null, now: number): void {
  if (!userinfo) return;
  execute(
    `UPDATE airports
        SET traffic_upload_bytes = ?, traffic_download_bytes = ?, traffic_total_bytes = ?,
            subscription_expires_at = ?, updated_at = ?
      WHERE id = ?`,
    [
      userinfo.uploadBytes,
      userinfo.downloadBytes,
      userinfo.totalBytes,
      userinfo.expiresAt,
      now,
      airportId,
    ],
  );
}

function emptyReport(runId: string, dryRun: boolean): SyncReport {
  return {
    runId,
    status: 'failed',
    dryRun,
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    skipped: 0,
    replaced: 0,
    nodes: [],
    userinfo: null,
    format: null,
    error: null,
    durationMs: 0,
  };
}

/**
 * Sync one airport.
 *
 * @throws AirportSyncBusyError when another sync for this airport is running in this process
 * @throws AirportNotFoundError when the airport does not exist
 * Never throws for a subscription problem: the report carries `status: 'failed'` and the
 * redacted reason, so the caller can answer 502 with a message that leaks nothing.
 */
export async function syncAirport(options: SyncOptions): Promise<SyncReport> {
  const now = options.now ?? Date.now();
  const startedAt = Date.now();
  const mode = options.dryRun ? 'dry-run' : 'apply';
  acquire(options.airportId);
  try {
    const airport = requireAirportRow(options.airportId);
    const runId = startRun(airport.id, mode, options.actor, now);
    const report = emptyReport(runId, options.dryRun === true);
    // Nodes the sync removed: their rows are gone, so their agents have to be named here.
    let removedIds: string[] = [];
    try {
      const url = openSubscriptionUrl(airport);
      const fetched = await fetchSubscription(url, options.transport);
      const parsed = parseSubscription(fetched.body);
      report.format = parsed.format;
      report.userinfo = fetched.userinfo
        ? { ...fetched.userinfo, expiresAt: fetched.userinfo.expiresAt }
        : null;
      const { kept, skipped, replaced } = dedupeParsed(parsed.nodes);
      report.skipped = parsed.skipped.length + skipped.length;
      report.replaced = replaced;
      // A dry run reports the diff it *would* apply; only the write is skipped (C-2).
      const applied = options.dryRun
        ? { ...previewNodes(airport.id, kept), removedIds: [] as string[] }
        : applyNodes({ airport, kept, now, userinfo: fetched.userinfo, runId });
      removedIds = applied.removedIds;
      Object.assign(report, {
        status: parsed.nodes.length > 0 ? 'ok' : 'failed',
        added: applied.added,
        updated: applied.updated,
        removed: applied.removed,
        unchanged: applied.unchanged,
        nodes: applied.report,
        error: parsed.nodes.length > 0 ? null : 'unrecognized subscription format',
      });
    } catch (error) {
      report.status = 'failed';
      report.error = error instanceof Error ? error.message : 'subscription sync failed';
    }
    report.durationMs = Date.now() - startedAt;
    finishRun({ runId, airportId: airport.id, report, mode, now });
    if (!options.dryRun && report.added + report.updated + report.removed > 0) {
      invalidateAirportAgents(airport.id, removedIds);
      await reloadCoreConfigAfterChange('a subscription sync changed the nodes').catch(
        () => false,
      );
    }
    return report;
  } finally {
    release(options.airportId);
  }
}

/**
 * Fail runs left `running` by a killed process.
 *
 * Called from the patrol heartbeat and next to `startCore()`: without it a crash during a
 * sync leaves a row that looks like work in progress forever.
 *
 * @returns how many rows were repaired.
 */
export function clearStaleSyncRuns(now: number = Date.now()): number {
  const threshold = now - STALE_SYNC_RUN_MS;
  const stale = queryAll<{ id: string; airport_id: string }>(
    "SELECT id, airport_id FROM airport_sync_runs WHERE status = 'running' AND started_at < ?",
    [threshold],
  );
  if (stale.length === 0) return 0;
  withTransaction(() => {
    for (const row of stale) {
      execute(
        "UPDATE airport_sync_runs SET status = 'failed', error = 'interrupted', finished_at = ? WHERE id = ?",
        [now, row.id],
      );
      execute(
        "UPDATE airports SET last_sync_status = 'failed', last_sync_error = 'interrupted', updated_at = ? WHERE id = ?",
        [now, row.airport_id],
      );
    }
  });
  return stale.length;
}

/** Decrypt a subscription URL for a caller that has already checked permissions. */
export function readSubscriptionUrl(airportId: string): string {
  const row = requireAirportRow(airportId);
  try {
    return open(row.subscription_url_enc);
  } catch {
    throw new AirportNotFoundError('stored subscription URL cannot be decrypted');
  }
}
