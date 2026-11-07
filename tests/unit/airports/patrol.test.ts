import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import { recordNodeFailure } from '@/lib/egress/nodes/state';
import {
  claimNodeForProbe,
  pickPatrolTargets,
  runEgressPatrolTick,
} from '@/lib/egress/patrol';
import { STALE_SYNC_RUN_MS, type SyncReport } from '@/lib/egress/subscribe/sync';
import type { NodeProbeResult } from '@/lib/egress/types';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * The egress patrol: two quotas per tick, an optimistic claim so two instances never probe
 * the same node, and a hard wall-clock budget so the pass always ends inside one heartbeat.
 *
 * Every case injects `budgetMs`: the production default is 25 s, which is longer than the
 * 15 s root `testTimeout`.
 */

const NOW = 1_700_000_000_000;

const OK_PROBE: NodeProbeResult = {
  ok: true,
  latencyMs: 5,
  health: 'ok',
  message: 'ok',
  source: 'manual',
};

function fakeReport(): SyncReport {
  return {
    runId: 'run-fake',
    status: 'ok',
    dryRun: false,
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 1,
    skipped: 0,
    nodes: [],
    userinfo: null,
    format: 'links',
    error: null,
    durationMs: 1,
  };
}

describe('patrol quotas and claims', () => {
  let airport: AirportPublic;
  let nodeIds: string[];

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_PATROL;
    delete process.env.AIRPORT_SYNC_ENABLED;
    delete process.env.AIRPORT_PATROL_BATCH;
    delete process.env.AIRPORT_PATROL_CONCURRENCY;
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
    nodeIds = Array.from({ length: 6 }, (_, index) =>
      createNode({
        airportId: airport.id,
        raw: {
          name: `HK-${index}`,
          protocol: 'socks5',
          server: `hk${index}.example.invalid`,
          port: 1080,
          credential: 'user:pass',
        },
      }).id,
    );
  });

  it('spends half the batch on the least recently checked nodes', () => {
    // Three are healthy and waiting; three failed a while ago and are out of cooldown.
    nodeIds.slice(0, 3).forEach((id, index) => {
      execute('UPDATE airport_nodes SET last_checked_at = ? WHERE id = ?', [NOW - 1_000 * (index + 1), id]);
    });
    nodeIds.slice(3).forEach((id) => {
      recordNodeFailure({ nodeId: id, message: 'tunnel refused', source: 'patrol', now: NOW - 600_000 });
    });

    const targets = pickPatrolTargets(4, NOW);
    expect(targets).toHaveLength(4);
    const ids = targets.map((target) => target.node.id);
    // The retry quota comes first: those are the nodes that can come back this tick.
    expect(ids.filter((id) => nodeIds.slice(3).includes(id))).toHaveLength(2);
    expect(ids.filter((id) => nodeIds.slice(0, 3).includes(id))).toEqual([
      // Least recently checked first: HK-2 was checked longest ago.
      nodeIds[2] as string,
      nodeIds[1] as string,
    ]);
  });

  it('leaves a failing node alone while its cooldown is still running', () => {
    recordNodeFailure({ nodeId: nodeIds[0] as string, message: 'x', source: 'patrol', now: NOW });
    const targets = pickPatrolTargets(10, NOW);
    expect(targets.map((target) => target.node.id)).not.toContain(nodeIds[0]);
    // One tick later the cooldown is history and the node is retried.
    const later = pickPatrolTargets(10, NOW + 61_000);
    expect(later.map((target) => target.node.id)).toContain(nodeIds[0]);
  });

  it('never probes an unsupported or a disabled node', () => {
    execute("UPDATE airport_nodes SET health = 'unsupported' WHERE id = ?", [nodeIds[0] as string]);
    execute('UPDATE airport_nodes SET enabled = 0 WHERE id = ?', [nodeIds[1] as string]);
    const ids = pickPatrolTargets(10, NOW).map((target) => target.node.id);
    expect(ids).not.toContain(nodeIds[0]);
    expect(ids).not.toContain(nodeIds[1]);
    expect(ids).toHaveLength(4);
  });

  it('lets only one caller claim a node', () => {
    const nodeId = nodeIds[0] as string;
    expect(claimNodeForProbe(nodeId, NOW, 60_000)).toBe(true);
    // A second instance (or a tick still running) loses the race and must skip.
    expect(claimNodeForProbe(nodeId, NOW, 60_000)).toBe(false);
    // The stale window reopens the node for the next pass.
    expect(claimNodeForProbe(nodeId, NOW + 60_001, 60_000)).toBe(true);
  });
});

describe('runEgressPatrolTick', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    delete process.env.AIRPORT_PATROL;
    delete process.env.AIRPORT_PATROL_BATCH;
    delete process.env.AIRPORT_PATROL_CONCURRENCY;
    delete process.env.AIRPORT_SYNC_ENABLED;
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
    });
  });

  function addNodes(count: number): string[] {
    return Array.from({ length: count }, (_, index) =>
      createNode({
        airportId: airport.id,
        raw: {
          name: `HK-${index}`,
          protocol: 'socks5',
          server: `hk${index}.example.invalid`,
          port: 1080,
          credential: 'user:pass',
        },
      }).id,
    );
  }

  it('syncs the due subscription and records one batch of probe results', async () => {
    const ids = addNodes(2);
    let syncCalls = 0;
    const probed: string[] = [];

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      sync: async () => {
        syncCalls += 1;
        return fakeReport();
      },
      probe: async (node) => {
        probed.push(node.id);
        return OK_PROBE;
      },
    });

    expect(syncCalls).toBe(1);
    expect(summary).toMatchObject({ synced: 1, syncError: null, probed: 2, ok: 2, failed: 0 });
    expect(probed.sort()).toEqual(ids.sort());
    const rows = ids.map((id) =>
      queryOne<{ health: string; last_probe_source: string; last_checked_at: number }>(
        'SELECT health, last_probe_source, last_checked_at FROM airport_nodes WHERE id = ?',
        [id],
      ),
    );
    expect(rows[0]).toMatchObject({ health: 'ok', last_probe_source: 'patrol', last_checked_at: NOW });
  });

  it('skips a node another caller already claimed', async () => {
    const [first, second] = addNodes(2) as [string, string];
    expect(claimNodeForProbe(first, NOW, 60_000)).toBe(true);
    const probed: string[] = [];

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      sync: async () => fakeReport(),
      probe: async (node) => {
        probed.push(node.id);
        return OK_PROBE;
      },
    });

    expect(probed).toEqual([second]);
    expect(summary).toMatchObject({ probed: 1, skipped: 1 });
  });

  it('stops when the budget runs out and leaves the rest for the next tick', async () => {
    const ids = addNodes(8);
    let probed = 0;

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 60,
      concurrency: 1,
      sync: async () => fakeReport(),
      probe: async () => {
        probed += 1;
        // Slower than the budget divided by the batch: the pass cannot finish.
        await new Promise((resolve) => setTimeout(resolve, 25));
        return OK_PROBE;
      },
    });

    expect(probed).toBeGreaterThan(0);
    expect(probed).toBeLessThan(ids.length);
    expect(summary.probed).toBe(probed);
    expect(summary.truncated).toBe(true);
    // Everything the pass never reached still has no `last_checked_at`.
    const unchecked = queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM airport_nodes WHERE airport_id = ? AND last_checked_at IS NULL',
      [airport.id],
    );
    expect(Number(unchecked?.total)).toBe(ids.length - probed);
  });

  it('does nothing at all when AIRPORT_PATROL=off, including the sync', async () => {
    addNodes(2);
    process.env.AIRPORT_PATROL = 'off';
    let syncCalls = 0;
    let probeCalls = 0;

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      sync: async () => {
        syncCalls += 1;
        return fakeReport();
      },
      probe: async () => {
        probeCalls += 1;
        return OK_PROBE;
      },
    });

    expect(summary).toEqual({
      synced: 0,
      syncError: null,
      probed: 0,
      ok: 0,
      failed: 0,
      skipped: 0,
      truncated: false,
      durationMs: 0,
    });
    expect(syncCalls).toBe(0);
    expect(probeCalls).toBe(0);
  });

  /**
   * C-3: with the airport patrol off this tick returns immediately, and the repair of a run a
   * killed process left `running` used to sit *after* that return - so the airport row said
   * "syncing" until someone clicked Sync by hand.
   */
  it('repairs a run killed mid-sync even when the patrol is off', async () => {
    addNodes(1);
    process.env.AIRPORT_PATROL = 'off';
    execute(
      `INSERT INTO airport_sync_runs (id, airport_id, started_at, finished_at, status, mode,
         added, updated, removed, unchanged, skipped, error, actor)
       VALUES ('killed-run', ?, ?, NULL, 'running', 'apply', 0, 0, 0, 0, 0, NULL, 'patrol')`,
      [airport.id, NOW - STALE_SYNC_RUN_MS - 60_000],
    );

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      probe: async () => OK_PROBE,
    });

    // The pass itself stays off...
    expect(summary.probed).toBe(0);
    // ...but the dead run is closed instead of pretending to be in progress.
    const row = queryOne<{ status: string; error: string | null; finished_at: number | null }>(
      'SELECT status, error, finished_at FROM airport_sync_runs WHERE id = ?',
      ['killed-run'],
    );
    expect(row).toEqual({ status: 'failed', error: 'interrupted', finished_at: NOW });
  });

  it('keeps probing when only the periodic sync is switched off', async () => {
    addNodes(1);
    process.env.AIRPORT_SYNC_ENABLED = 'off';
    let syncCalls = 0;

    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      sync: async () => {
        syncCalls += 1;
        return fakeReport();
      },
      probe: async () => OK_PROBE,
    });

    expect(syncCalls).toBe(0);
    expect(summary).toMatchObject({ synced: 0, probed: 1, ok: 1 });
  });

  it('reports a sync failure without stopping the probe batch', async () => {
    addNodes(1);
    const summary = await runEgressPatrolTick({
      now: NOW,
      budgetMs: 5_000,
      sync: async () => {
        throw new Error('a sync for this airport is already running');
      },
      probe: async () => OK_PROBE,
    });

    expect(summary.syncError).toBe('a sync for this airport is already running');
    expect(summary.synced).toBe(0);
    expect(summary.probed).toBe(1);
  });
});
