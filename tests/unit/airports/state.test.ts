import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { createAirport } from '@/lib/egress/airports/crud';
import { createNode } from '@/lib/egress/nodes/crud';
import {
  NODE_COOLDOWN_FIRST_MS,
  NODE_COOLDOWN_REPEAT_MS,
  NODE_COOLDOWN_SECOND_MS,
  healthForLatency,
  markNodesUnsupported,
  nodeCooldownForFailures,
  recordEgressFailure,
  recordEgressSuccess,
  recordNodeFailure,
  recordNodeSuccess,
  recordProbeResult,
  resetNodeHealth,
  resetUnsupportedNodes,
} from '@/lib/egress/nodes/state';
import { DIRECT_ATTEMPT } from '@/lib/egress/types';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * Node health bookkeeping: the cooldown ladder, the `degraded` threshold, and the 搂3.5.1
 * transition table row by row. The row that matters most is `unsupported -> unknown`:
 * it means "we could not try before", not "we tried and it worked", so the failure streak
 * has to survive it.
 */

const NOW = 1_700_000_000_000;

interface NodeRow {
  health: string;
  consecutive_failures: number;
  cooldown_until: number | null;
  last_error: string | null;
  last_latency_ms: number | null;
  last_probe_source: string | null;
  success_count: number;
  failure_count: number;
  last_ok_at: number | null;
}

function row(nodeId: string): NodeRow {
  const found = queryOne<NodeRow>('SELECT * FROM airport_nodes WHERE id = ?', [nodeId]);
  if (!found) throw new Error('node row disappeared');
  return found;
}

describe('node health state', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake-token',
    });
  });

  function socksNode(server = 'hk1.example.invalid'): string {
    return createNode({
      airportId: airport.id,
      raw: { name: 'HK-1', protocol: 'socks5', server, port: 1080, credential: 'user:pass' },
    }).id;
  }

  function coreNode(server = 'vless1.example.invalid', protocol = 'vless'): string {
    return createNode({
      airportId: airport.id,
      raw: { name: 'VL-1', protocol, server, port: 443, credential: 'uuid-value' },
    }).id;
  }

  it('ladders the cooldown 60 s / 5 min / 15 min and caps there', () => {
    expect(nodeCooldownForFailures(0)).toBe(NODE_COOLDOWN_FIRST_MS);
    expect(nodeCooldownForFailures(1)).toBe(NODE_COOLDOWN_FIRST_MS);
    expect(nodeCooldownForFailures(2)).toBe(NODE_COOLDOWN_SECOND_MS);
    expect(nodeCooldownForFailures(3)).toBe(NODE_COOLDOWN_REPEAT_MS);
    expect(nodeCooldownForFailures(9)).toBe(NODE_COOLDOWN_REPEAT_MS);
    expect([NODE_COOLDOWN_FIRST_MS, NODE_COOLDOWN_SECOND_MS, NODE_COOLDOWN_REPEAT_MS]).toEqual([
      60_000, 300_000, 900_000,
    ]);
  });

  it('walks the real ladder one failure at a time', () => {
    const nodeId = socksNode();
    recordNodeFailure({ nodeId, message: 'connect ECONNREFUSED', source: 'traffic', now: NOW });
    expect(row(nodeId)).toMatchObject({ health: 'failing', consecutive_failures: 1 });
    expect(row(nodeId).cooldown_until).toBe(NOW + NODE_COOLDOWN_FIRST_MS);

    recordNodeFailure({ nodeId, message: 'second', source: 'traffic', now: NOW });
    expect(row(nodeId).cooldown_until).toBe(NOW + NODE_COOLDOWN_SECOND_MS);

    recordNodeFailure({ nodeId, message: 'third', source: 'traffic', now: NOW });
    expect(row(nodeId).cooldown_until).toBe(NOW + NODE_COOLDOWN_REPEAT_MS);
    recordNodeFailure({ nodeId, message: 'fourth', source: 'traffic', now: NOW });
    expect(row(nodeId)).toMatchObject({ consecutive_failures: 4, failure_count: 4 });
    expect(row(nodeId).cooldown_until).toBe(NOW + NODE_COOLDOWN_REPEAT_MS);
  });

  it('clears everything on one success', () => {
    const nodeId = socksNode();
    recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
    recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
    recordNodeSuccess({ nodeId, latencyMs: 42, source: 'traffic', now: NOW + 1_000 });

    expect(row(nodeId)).toMatchObject({
      health: 'ok',
      consecutive_failures: 0,
      cooldown_until: null,
      last_error: null,
      last_latency_ms: 42,
      last_probe_source: 'traffic',
      success_count: 1,
      failure_count: 2,
      last_ok_at: NOW + 1_000,
    });
  });

  it('calls a slow-but-successful probe degraded at the AIRPORT_SLOW_MS threshold', () => {
    expect(healthForLatency(0, 1_500)).toBe('ok');
    expect(healthForLatency(1_499, 1_500)).toBe('ok');
    expect(healthForLatency(1_500, 1_500)).toBe('degraded');
    expect(healthForLatency(8_000, 1_500)).toBe('degraded');

    const nodeId = socksNode();
    recordNodeSuccess({ nodeId, latencyMs: 1_500, source: 'manual', now: NOW });
    expect(row(nodeId).health).toBe('degraded');
    recordNodeSuccess({ nodeId, latencyMs: 1_499, source: 'manual', now: NOW });
    expect(row(nodeId).health).toBe('ok');
  });

  it('resets one node back to unknown and keeps the lifetime counters', () => {
    const nodeId = socksNode();
    recordNodeFailure({ nodeId, message: 'x', source: 'traffic', now: NOW });
    recordNodeSuccess({ nodeId, latencyMs: 10, source: 'traffic', now: NOW });
    recordNodeFailure({ nodeId, message: 'y', source: 'traffic', now: NOW });
    resetNodeHealth(nodeId, NOW + 5);
    expect(row(nodeId)).toMatchObject({
      health: 'unknown',
      consecutive_failures: 0,
      cooldown_until: null,
      last_error: null,
      last_latency_ms: null,
      last_probe_source: null,
      success_count: 1,
      failure_count: 2,
    });
  });

  it('books nothing for a probe that could not tell (health null)', () => {
    const nodeId = socksNode();
    recordProbeResult(
      nodeId,
      { ok: false, latencyMs: 0, health: null, message: 'the egress core is not running', source: 'core' },
      'manual',
      NOW,
    );
    expect(row(nodeId)).toMatchObject({ health: 'unknown', consecutive_failures: 0, failure_count: 0 });
  });

  it('never blames a node for a direct attempt', () => {
    const nodeId = socksNode();
    recordEgressFailure(DIRECT_ATTEMPT, new Error('upstream 500'));
    recordEgressSuccess(DIRECT_ATTEMPT, 12);
    expect(row(nodeId)).toMatchObject({ failure_count: 0, success_count: 0 });
  });
});

describe('搂3.5.1 transition table', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake-token',
    });
  });

  function node(protocol: string, server: string): string {
    return createNode({
      airportId: airport.id,
      raw: { name: `${protocol}-1`, protocol, server, port: 443, credential: 'secret-value' },
    }).id;
  }

  it('moves any health to unsupported when the engine cannot dial the protocol', () => {
    const vlessId = node('vless', 'vless1.example.invalid');
    const socksId = node('socks5', 'socks1.example.invalid');
    recordNodeSuccess({ nodeId: vlessId, latencyMs: 5, source: 'manual', now: NOW });
    recordNodeSuccess({ nodeId: socksId, latencyMs: 5, source: 'manual', now: NOW });

    const changed = markNodesUnsupported('builtin', NOW);
    expect(changed).toBe(1);
    expect(row(vlessId).health).toBe('unsupported');
    // The builtin engine can dial socks5, so that node keeps the health it earned.
    expect(row(socksId).health).toBe('ok');
    // Idempotent: nothing left to mark.
    expect(markNodesUnsupported('builtin', NOW)).toBe(0);
  });

  it('moves unsupported back to unknown without touching the failure streak', () => {
    const vlessId = node('vless', 'vless1.example.invalid');
    const socksId = node('socks5', 'socks1.example.invalid');
    recordNodeSuccess({ nodeId: socksId, latencyMs: 5, source: 'manual', now: NOW });
    markNodesUnsupported('builtin', NOW);
    // A streak earned while the node was still dialable has to survive the round trip.
    setStreak(vlessId, 3, NOW + 60_000);

    expect(resetUnsupportedNodes('core', NOW)).toBe(1);
    expect(row(vlessId)).toMatchObject({
      health: 'unknown',
      consecutive_failures: 3,
      cooldown_until: NOW + 60_000,
    });
    // A protocol the engine does cover is not part of that reset.
    expect(row(socksId).health).toBe('ok');
  });

  it('leaves a core protocol alone when the builtin engine is reset', () => {
    const vlessId = node('vless', 'vless1.example.invalid');
    markNodesUnsupported('builtin', NOW);
    expect(resetUnsupportedNodes('builtin', NOW)).toBe(0);
    expect(row(vlessId).health).toBe('unsupported');
  });

  it('moves unknown / ok / degraded to failing with one more strike and a cooldown', () => {
    const unknownId = node('socks5', 'a.example.invalid');
    const okId = node('socks5', 'b.example.invalid');
    const degradedId = node('socks5', 'c.example.invalid');
    recordNodeSuccess({ nodeId: okId, latencyMs: 10, source: 'traffic', now: NOW });
    recordNodeSuccess({ nodeId: degradedId, latencyMs: 5_000, source: 'traffic', now: NOW });
    expect(row(degradedId).health).toBe('degraded');

    for (const nodeId of [unknownId, okId, degradedId]) {
      recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
      expect(row(nodeId)).toMatchObject({ health: 'failing', consecutive_failures: 1 });
      expect(row(nodeId).cooldown_until).toBe(NOW + NODE_COOLDOWN_FIRST_MS);
      expect(row(nodeId).last_error).toBe('tunnel refused');
    }
  });

  it('moves failing back to ok or degraded on a success', () => {
    const fastId = node('socks5', 'a.example.invalid');
    const slowId = node('socks5', 'b.example.invalid');
    for (const nodeId of [fastId, slowId]) {
      recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
      recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
    }
    recordNodeSuccess({ nodeId: fastId, latencyMs: 20, source: 'patrol', now: NOW + 10 });
    recordNodeSuccess({ nodeId: slowId, latencyMs: 9_000, source: 'patrol', now: NOW + 10 });
    expect(row(fastId)).toMatchObject({ health: 'ok', consecutive_failures: 0, cooldown_until: null });
    expect(row(slowId)).toMatchObject({
      health: 'degraded',
      consecutive_failures: 0,
      cooldown_until: null,
    });
  });
});

/** Put a node straight into a "failing with a streak earned earlier" state. */
function setStreak(nodeId: string, failures: number, cooldownUntil: number): void {
  execute(
    'UPDATE airport_nodes SET consecutive_failures = ?, cooldown_until = ? WHERE id = ?',
    [failures, cooldownUntil, nodeId],
  );
}

