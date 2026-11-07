import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import { coreNameFor } from '@/lib/egress/nodes/validation';
import type { SubscriptionFetchResult, SubscriptionTransport } from '@/lib/egress/subscribe/fetch';
import {
  AirportSyncBusyError,
  STALE_SYNC_RUN_MS,
  clearStaleSyncRuns,
  isSyncRunning,
  syncAirport,
} from '@/lib/egress/subscribe/sync';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * One subscription sync: fetch -> parse -> diff -> apply.
 *
 * The transport seam replaces the network entirely (`node:https` never runs), so every
 * case here is about the diff, the transaction, the run row and the per-airport lock.
 */

const NODE_A = 'socks5://a-user:a-pass@a.example.invalid:1080#NODE-A';
const NODE_B = 'socks5://b-user:b-pass@b.example.invalid:1080#NODE-B';
const NODE_C = 'socks5://c-user:c-pass@c.example.invalid:1080#NODE-C';
const NOW = 1_700_000_000_000;

function bodyOf(...lines: string[]): string {
  return lines.join('\n');
}

/** A transport that answers with a fixed body and never touches a socket. */
function transportReturning(body: string, userinfo: SubscriptionFetchResult['userinfo'] = null): SubscriptionTransport {
  return async () => ({
    body,
    contentType: 'text/plain; charset=utf-8',
    userinfo,
    bytes: body.length,
    redirectLocation: null,
  });
}

interface NodeRow {
  id: string;
  name: string;
  enabled: number;
  position: number;
  source: string;
  missing_since: number | null;
  core_name: string | null;
  health: string;
}

function nodeRows(airportId: string): NodeRow[] {
  return queryAll<NodeRow>('SELECT * FROM airport_nodes WHERE airport_id = ? ORDER BY position', [
    airportId,
  ]);
}

function nodeCount(airportId: string): number {
  const row = queryOne<{ node_count: number }>('SELECT node_count FROM airports WHERE id = ?', [
    airportId,
  ]);
  return Number(row?.node_count ?? -1);
}

interface RunRow {
  status: string;
  mode: string;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  skipped: number;
  error: string | null;
  actor: string;
  finished_at: number | null;
}

function runRows(airportId: string): RunRow[] {
  return queryAll<RunRow>('SELECT * FROM airport_sync_runs WHERE airport_id = ?', [airportId]);
}

describe('syncAirport', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_PRUNE_MISSING;
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake-token',
    });
  });

  it('adds every node on the first sync', async () => {
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A, NODE_B)),
    });

    expect(report).toMatchObject({
      status: 'ok',
      dryRun: false,
      added: 2,
      updated: 0,
      removed: 0,
      unchanged: 0,
      skipped: 0,
      format: 'links',
      error: null,
    });
    expect(report.nodes.map((entry) => entry.action)).toEqual(['add', 'add']);
    const rows = nodeRows(airport.id);
    expect(rows.map((row) => row.name)).toEqual(['NODE-A', 'NODE-B']);
    expect(rows.map((row) => row.source)).toEqual(['subscription', 'subscription']);
    expect(nodeCount(airport.id)).toBe(2);
    expect(runRows(airport.id)[0]).toMatchObject({
      status: 'ok',
      mode: 'apply',
      added: 2,
      actor: 'admin',
    });
  });

  it('is idempotent: a second sync of the same body changes nothing', async () => {
    const transport = transportReturning(bodyOf(NODE_A, NODE_B));
    await syncAirport({ airportId: airport.id, actor: 'admin', now: NOW, transport });
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW + 60_000,
      transport,
    });

    expect(report).toMatchObject({ status: 'ok', added: 0, updated: 0, removed: 0, unchanged: 2 });
    expect(report.nodes.map((entry) => entry.action)).toEqual(['keep', 'keep']);
    expect(nodeRows(airport.id)).toHaveLength(2);
    expect(runRows(airport.id)).toHaveLength(2);
  });

  it('marks a node the subscription dropped and recomputes node_count', async () => {
    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A, NODE_B)),
    });
    const droppedId = nodeRows(airport.id)[1]?.id as string;

    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW + 60_000,
      transport: transportReturning(bodyOf(NODE_A)),
    });

    expect(report).toMatchObject({ status: 'ok', added: 0, updated: 0, removed: 1, unchanged: 1 });
    expect(report.nodes.map((entry) => entry.action)).toEqual(['keep', 'remove']);
    const dropped = nodeRows(airport.id).find((row) => row.id === droppedId);
    expect(dropped).toMatchObject({ enabled: 0, missing_since: NOW + 60_000 });
    // `mark` keeps the row on purpose: history and log rows still resolve.
    expect(nodeRows(airport.id)).toHaveLength(2);
    expect(nodeCount(airport.id)).toBe(2);
  });

  it('deletes a dropped node under AIRPORT_PRUNE_MISSING=delete', async () => {
    process.env.AIRPORT_PRUNE_MISSING = 'delete';
    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A, NODE_B)),
    });
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW + 60_000,
      transport: transportReturning(bodyOf(NODE_A, NODE_C)),
    });

    expect(report).toMatchObject({ removed: 1, added: 1, unchanged: 1 });
    expect(nodeRows(airport.id).map((row) => row.name).sort()).toEqual(['NODE-A', 'NODE-C']);
    expect(nodeCount(airport.id)).toBe(2);
  });

  it('never flips the operator enabled flag back on when a missing node returns', async () => {
    const transport = transportReturning(bodyOf(NODE_A, NODE_B));
    await syncAirport({ airportId: airport.id, actor: 'admin', now: NOW, transport });
    const nodeBId = nodeRows(airport.id)[1]?.id as string;
    execute('UPDATE airport_nodes SET enabled = 0 WHERE id = ?', [nodeBId]);

    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW + 60_000,
      transport: transportReturning(bodyOf(NODE_A)),
    });
    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW + 120_000,
      transport,
    });

    const back = nodeRows(airport.id).find((row) => row.id === nodeBId);
    expect(back).toMatchObject({ enabled: 0, missing_since: null });
  });

  it('rolls the whole node write back when one row cannot be inserted', async () => {
    // A manual node squatting on the core name the second subscription node will claim:
    // the first insert succeeds, the second hits the UNIQUE index, the transaction rolls
    // back and no "half imported" subscription is left behind.
    const manual = createNode({
      airportId: airport.id,
      raw: {
        name: 'MANUAL',
        protocol: 'socks5',
        server: 'manual.example.invalid',
        port: 1080,
        credential: 'user:pass',
      },
    });
    execute('UPDATE airport_nodes SET core_name = ? WHERE id = ?', [
      coreNameFor(airport.id, 'NODE-B', 'b.example.invalid', 1080),
      manual.id,
    ]);

    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A, NODE_B)),
    });

    expect(report.status).toBe('failed');
    expect(report.error).toMatch(/UNIQUE constraint failed/);
    expect(report.added).toBe(0);
    expect(nodeRows(airport.id).map((row) => row.name)).toEqual(['MANUAL']);
    expect(nodeCount(airport.id)).toBe(1);
    expect(runRows(airport.id)[0]).toMatchObject({ status: 'failed' });
  });

  it('writes no node on a dry run but still records the run', async () => {
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      dryRun: true,
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A, NODE_B)),
    });

    expect(report).toMatchObject({ dryRun: true, status: 'ok', added: 0, updated: 0, unchanged: 2 });
    expect(report.nodes).toEqual([]);
    expect(nodeRows(airport.id)).toHaveLength(0);
    expect(nodeCount(airport.id)).toBe(0);
    expect(runRows(airport.id)[0]).toMatchObject({ mode: 'dry-run', status: 'ok', unchanged: 2 });
    // A dry run must not pretend the airport is in sync.
    const row = queryOne<{ last_sync_at: number | null }>(
      'SELECT last_sync_at FROM airports WHERE id = ?',
      [airport.id],
    );
    expect(row?.last_sync_at).toBeNull();
  });

  it('reports a fetch failure as a failed run instead of throwing', async () => {
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: async () => {
        throw new Error('subscription fetch failed (ECONNREFUSED)');
      },
    });
    expect(report.status).toBe('failed');
    expect(report.error).toBe('subscription fetch failed (ECONNREFUSED)');
    expect(runRows(airport.id)[0]).toMatchObject({ status: 'failed' });
    const row = queryOne<{ last_sync_status: string | null }>(
      'SELECT last_sync_status FROM airports WHERE id = ?',
      [airport.id],
    );
    expect(row?.last_sync_status).toBe('failed');
  });

  it('lets only one sync of an airport run at a time', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transport: SubscriptionTransport = async () => {
      await gate;
      return {
        body: bodyOf(NODE_A),
        contentType: 'text/plain',
        userinfo: null,
        bytes: NODE_A.length,
        redirectLocation: null,
      };
    };

    const first = syncAirport({ airportId: airport.id, actor: 'admin', now: NOW, transport });
    await waitFor(() => isSyncRunning(airport.id));
    await expect(
      syncAirport({ airportId: airport.id, actor: 'patrol', now: NOW, transport }),
    ).rejects.toBeInstanceOf(AirportSyncBusyError);
    expect(isSyncRunning(airport.id)).toBe(true);

    (release as unknown as () => void)();
    const report = await first;
    expect(report.added).toBe(1);
    expect(isSyncRunning(airport.id)).toBe(false);
    // The lock is released again: a later sync is accepted.
    await expect(
      syncAirport({ airportId: airport.id, actor: 'admin', now: NOW, transport }),
    ).resolves.toMatchObject({ unchanged: 1 });
  });

  it('repairs a run left running by a killed process', async () => {
    execute(
      `INSERT INTO airport_sync_runs (id, airport_id, started_at, finished_at, status, mode,
         added, updated, removed, unchanged, skipped, error, actor)
       VALUES ('stale-run', ?, ?, NULL, 'running', 'apply', 0, 0, 0, 0, 0, NULL, 'admin')`,
      [airport.id, NOW - STALE_SYNC_RUN_MS - 60_000],
    );

    expect(clearStaleSyncRuns(NOW)).toBe(1);
    const repaired = runRows(airport.id).find((row) => row.status === 'failed');
    expect(repaired).toMatchObject({ error: 'interrupted', finished_at: NOW });
    const row = queryOne<{ last_sync_status: string | null; last_sync_error: string | null }>(
      'SELECT last_sync_status, last_sync_error FROM airports WHERE id = ?',
      [airport.id],
    );
    expect(row).toMatchObject({ last_sync_status: 'failed', last_sync_error: 'interrupted' });
    // Nothing left to repair on the next pass.
    expect(clearStaleSyncRuns(NOW)).toBe(0);
  });

  it('counts duplicates and informational entries as skipped', async () => {
    const report = await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(
        bodyOf(NODE_A, NODE_A, 'hysteria2://pass@h.example.invalid:443?sni=a&insecure=1#剩余流量：1 GB'),
      ),
    });
    // One duplicate endpoint plus one plan banner: neither becomes a node.
    expect(report.skipped).toBe(2);
    expect(report.added).toBe(1);
    expect(nodeRows(airport.id).map((row) => row.name)).toEqual(['NODE-A']);
  });

  it('stores the subscription traffic counters when the transport reports them', async () => {
    await syncAirport({
      airportId: airport.id,
      actor: 'admin',
      now: NOW,
      transport: transportReturning(bodyOf(NODE_A), {
        uploadBytes: 1,
        downloadBytes: 2,
        totalBytes: 3,
        expiresAt: NOW + 10_000,
      }),
    });
    const row = queryOne<{
      traffic_upload_bytes: number;
      traffic_download_bytes: number;
      traffic_total_bytes: number;
      subscription_expires_at: number;
    }>('SELECT * FROM airports WHERE id = ?', [airport.id]);
    expect(row).toMatchObject({
      traffic_upload_bytes: 1,
      traffic_download_bytes: 2,
      traffic_total_bytes: 3,
      subscription_expires_at: NOW + 10_000,
    });
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition never became true');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
