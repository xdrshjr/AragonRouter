import { beforeEach, describe, expect, it } from 'vitest';
import { createAirport, updateAirport } from '@/lib/egress/airports/crud';
import { createNode, updateNode } from '@/lib/egress/nodes/crud';
import {
  interleaveNodeLists,
  listAirportNodeStubs,
  orderNodes,
  previewAirportNodeOrder,
  readAirportCursor,
  selectAirportNodeOrder,
  shuffleNodes,
  type NodeStub,
} from '@/lib/egress/nodes/selection';
import { recordNodeFailure } from '@/lib/egress/nodes/state';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * Plan ordering: four tiers, three strategies, and the interleave of a multi-airport
 * binding. Cooling nodes are reordered, never removed - a fully cooling pool must still
 * serve a request instead of answering 503.
 */

const NOW = 1_700_000_000_000;

function stub(overrides: Partial<NodeStub> & Pick<NodeStub, 'id'>): NodeStub {
  return {
    airportId: 'airport-1',
    position: 0,
    health: 'ok',
    cooldownUntil: null,
    consecutiveFailures: 0,
    enabled: true,
    engine: 'builtin',
    protocol: 'socks5',
    lastLatencyMs: null,
    ...overrides,
  };
}

describe('orderNodes tiers', () => {
  it('orders normal -> degraded -> observation -> cooling', () => {
    const stubs: NodeStub[] = [
      stub({ id: 'cooling-late', health: 'failing', cooldownUntil: NOW + 9_000, position: 0 }),
      stub({ id: 'degraded-slow', health: 'degraded', lastLatencyMs: 4_000, position: 1 }),
      stub({ id: 'observation-2', health: 'failing', consecutiveFailures: 2, position: 2 }),
      stub({ id: 'normal-unknown', health: 'unknown', position: 3 }),
      stub({ id: 'degraded-fast', health: 'degraded', lastLatencyMs: 1_600, position: 4 }),
      stub({ id: 'cooling-soon', health: 'ok', cooldownUntil: NOW + 1_000, position: 5 }),
      stub({ id: 'normal-ok', health: 'ok', position: 6 }),
      stub({ id: 'observation-1', health: 'failing', consecutiveFailures: 1, position: 7 }),
    ];
    const { ordered, normal } = orderNodes({ stubs, strategy: 'failover', cursor: 0, now: NOW });
    expect(ordered.map((entry) => entry.id)).toEqual([
      'normal-unknown',
      'normal-ok',
      'degraded-fast',
      'degraded-slow',
      'observation-1',
      'observation-2',
      'cooling-soon',
      'cooling-late',
    ]);
    expect(normal).toBe(2);
  });

  it('keeps a cooling node in the plan instead of dropping it', () => {
    const stubs: NodeStub[] = [
      stub({ id: 'cooling', health: 'failing', cooldownUntil: NOW + 60_000 }),
      stub({ id: 'cooling-2', health: 'failing', cooldownUntil: NOW + 1 }),
    ];
    const { ordered, normal } = orderNodes({ stubs, strategy: 'failover', cursor: 0, now: NOW });
    expect(normal).toBe(0);
    expect(ordered.map((entry) => entry.id)).toEqual(['cooling-2', 'cooling']);
  });

  it('moves a failing node whose cooldown expired to the observation tier', () => {
    const stubs: NodeStub[] = [
      stub({ id: 'cooling', health: 'failing', cooldownUntil: NOW + 5_000 }),
      stub({ id: 'recovered', health: 'failing', consecutiveFailures: 1, cooldownUntil: NOW - 1 }),
    ];
    const { ordered } = orderNodes({ stubs, strategy: 'failover', cursor: 0, now: NOW });
    expect(ordered.map((entry) => entry.id)).toEqual(['recovered', 'cooling']);
  });
});

describe('orderNodes strategies', () => {
  const stubs: NodeStub[] = [
    stub({ id: 'a', position: 0 }),
    stub({ id: 'b', position: 1 }),
    stub({ id: 'c', position: 2 }),
    stub({ id: 'd', position: 3 }),
  ];

  it('failover follows position', () => {
    expect(
      orderNodes({ stubs, strategy: 'failover', cursor: 3, now: NOW }).ordered.map((s) => s.id),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('round-robin rotates the normal tier by the cursor and wraps', () => {
    expect(
      orderNodes({ stubs, strategy: 'round-robin', cursor: 1, now: NOW }).ordered.map((s) => s.id),
    ).toEqual(['b', 'c', 'd', 'a']);
    expect(
      orderNodes({ stubs, strategy: 'round-robin', cursor: 6, now: NOW }).ordered.map((s) => s.id),
    ).toEqual(['c', 'd', 'a', 'b']);
  });

  it('random shuffles the normal tier with the injected generator only', () => {
    const shuffled = orderNodes({ stubs, strategy: 'random', cursor: 0, now: NOW, rng: () => 0 });
    expect(shuffled.ordered).toEqual(shuffleNodes(stubs, () => 0));
    expect(shuffled.ordered.map((s) => s.id)).toEqual(['b', 'c', 'd', 'a']);
    expect(shuffled.normal).toBe(4);
    // The strategy never reaches past the normal tier.
    const mixed: NodeStub[] = [
      stub({ id: 'degraded', health: 'degraded', lastLatencyMs: 2_000 }),
      stub({ id: 'n1', position: 1 }),
      stub({ id: 'n2', position: 2 }),
    ];
    const result = orderNodes({ stubs: mixed, strategy: 'random', cursor: 0, now: NOW, rng: () => 0 });
    expect(result.ordered[result.ordered.length - 1]?.id).toBe('degraded');
  });
});

describe('airport-backed selection', () => {
  let airport: AirportPublic;

  beforeEach(() => {
    prepareTestEnv();
    airport = createAirport({
      name: 'Alpha',
      subscriptionUrl: 'https://sub.example.invalid/link?token=fake-token',
    });
  });

  function addNode(overrides: Record<string, unknown> = {}): string {
    const created = createNode({
      airportId: airport.id,
      raw: {
        name: 'HK-1',
        protocol: 'socks5',
        server: 'hk1.example.invalid',
        port: 1080,
        credential: 'user:pass',
        ...overrides,
      },
    });
    return created.id;
  }

  it('excludes a protocol the running engine cannot dial', () => {
    addNode({ server: 'hk1.example.invalid' });
    addNode({ server: 'vless1.example.invalid', protocol: 'vless', port: 443, credential: 'uuid' });
    const stubs = listAirportNodeStubs(airport.id, NOW);
    expect(stubs.map((entry) => entry.protocol)).toEqual(['socks5']);
    expect(previewAirportNodeOrder(airport.id, 'failover', NOW).map((entry) => entry.protocol)).toEqual([
      'socks5',
    ]);
  });

  it('excludes a disabled node and a nodes table of a disabled airport', () => {
    const nodeId = addNode();
    expect(listAirportNodeStubs(airport.id, NOW)).toHaveLength(1);
    updateNode(nodeId, { enabled: false });
    expect(listAirportNodeStubs(airport.id, NOW)).toEqual([]);
    updateNode(nodeId, { enabled: true });
    expect(listAirportNodeStubs(airport.id, NOW)).toHaveLength(1);

    updateAirport(airport.id, { enabled: false });
    expect(listAirportNodeStubs(airport.id, NOW)).toEqual([]);
  });

  it('advances the cursor only when the normal tier is non-empty', () => {
    const nodeId = addNode();
    expect(readAirportCursor(airport.id).cursor).toBe(0);
    selectAirportNodeOrder(airport.id, 'round-robin', NOW);
    expect(readAirportCursor(airport.id).cursor).toBe(1);

    // A failing node in cooldown is the only candidate: the cursor must not move.
    recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
    expect(listAirportNodeStubs(airport.id, NOW)[0]?.cooldownUntil).toBeGreaterThan(NOW);
    selectAirportNodeOrder(airport.id, 'round-robin', NOW);
    expect(readAirportCursor(airport.id).cursor).toBe(1);
    // ... and the node is still handed out: reordered, never removed.
    expect(previewAirportNodeOrder(airport.id, 'round-robin', NOW).map((entry) => entry.id)).toEqual([
      nodeId,
    ]);
  });

  it('does not move the cursor for a preview or a non round-robin strategy', () => {
    addNode();
    previewAirportNodeOrder(airport.id, 'round-robin', NOW);
    selectAirportNodeOrder(airport.id, 'failover', NOW);
    selectAirportNodeOrder(airport.id, 'random', NOW);
    expect(readAirportCursor(airport.id).cursor).toBe(0);
  });
});

describe('interleaveNodeLists', () => {
  const list = (prefix: string, count: number): NodeStub[] =>
    Array.from({ length: count }, (_, index) => stub({ id: `${prefix}${index}` }));

  it('interleaves equally long lists one round at a time', () => {
    expect(interleaveNodeLists([list('a', 2), list('b', 2)]).map((s) => s.id)).toEqual([
      'a0',
      'b0',
      'a1',
      'b1',
    ]);
  });

  it('lets the shorter list drop out and the rest continue in order', () => {
    expect(interleaveNodeLists([list('a', 3), list('b', 1)]).map((s) => s.id)).toEqual([
      'a0',
      'b0',
      'a1',
      'a2',
    ]);
    expect(interleaveNodeLists([list('a', 1), list('b', 3), list('c', 2)]).map((s) => s.id)).toEqual([
      'a0',
      'b0',
      'c0',
      'b1',
      'c1',
      'b2',
    ]);
  });

  it('rotates the starting list by the cursor so two requests do not favour airport #1', () => {
    const lists = [list('a', 2), list('b', 2), list('c', 2)];
    expect(interleaveNodeLists(lists, 0).map((s) => s.id).slice(0, 3)).toEqual(['a0', 'b0', 'c0']);
    expect(interleaveNodeLists(lists, 1).map((s) => s.id).slice(0, 3)).toEqual(['b0', 'c0', 'a0']);
    expect(interleaveNodeLists(lists, 2).map((s) => s.id).slice(0, 3)).toEqual(['c0', 'a0', 'b0']);
    expect(interleaveNodeLists(lists, 5).map((s) => s.id).slice(0, 3)).toEqual(['c0', 'a0', 'b0']);
  });

  it('ignores empty lists and answers [] when every list is empty', () => {
    expect(interleaveNodeLists([])).toEqual([]);
    expect(interleaveNodeLists([[], []])).toEqual([]);
    expect(interleaveNodeLists([[], list('a', 1)]).map((s) => s.id)).toEqual(['a0']);
  });
});
