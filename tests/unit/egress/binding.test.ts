import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execute } from '@/lib/db';
import { createAirport, updateAirport } from '@/lib/egress/airports/crud';
import {
  getProviderEgressPublic,
  previewEgressPlan,
  putProviderEgress,
  readProviderEgress,
  resolveEgressPlan,
} from '@/lib/egress/binding';
import { createNode, updateNode } from '@/lib/egress/nodes/crud';
import { recordNodeFailure } from '@/lib/egress/nodes/state';
import { EgressError, type EgressPlan } from '@/lib/egress/types';
import { createProvider } from '@/lib/providers';
import type { AirportPublic } from '@/lib/types';
import { prepareTestEnv } from '../test-helpers';

/**
 * Provider -> airport binding and the plan one request uses.
 *
 * The two decisions encoded here are acceptance criteria: an empty pool with
 * `allowDirectFallback = 0` throws (no silent fallback to the server IP), and a failed pin
 * never becomes a direct call - it falls back to the pool under the same rule.
 */

const NOW = 1_700_000_000_000;

function airpot(...nodes: Array<Record<string, unknown>>): { airport: AirportPublic; ids: string[] } {
  const airport = createAirport({
    name: 'Alpha',
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  const ids = nodes.map((overrides, index) =>
    createNode({
      airportId: airport.id,
      raw: {
        name: `HK-${index}`,
        protocol: 'socks5',
        server: `hk${index}.example.invalid`,
        port: 1080,
        credential: 'user:pass',
        ...overrides,
      },
    }).id,
  );
  return { airport, ids };
}

function attemptsOf(plan: EgressPlan, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const attempt = plan.attemptAt(index);
    return attempt.kind === 'direct' ? 'direct' : attempt.node.name;
  });
}

describe('mode=direct', () => {
  let providerId: string;

  beforeEach(() => {
    prepareTestEnv();
    providerId = createProvider({
      name: 'Pool',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
  });

  it('reports a configured core that is not running as core_unavailable', () => {
    // P1-2 / C-6: the reason existed in the DTO and in the console's labels but nothing ever
    // produced it, so a core crash window left `vless` nodes in the plan and the request died
    // inside the dialer with a 503 nobody could explain from the preview.
    process.env.AIRPORT_CORE = 'mihomo';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { airport } = airpot({
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      });
      putProviderEgress(
        providerId,
        { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
        NOW,
      );

      const preview = previewEgressPlan(providerId, NOW);
      // The core is configured (so the protocol is *supported*) but not running.
      expect(preview.excluded.core_unavailable).toBe(1);
      expect(preview.excluded.protocol_unsupported).toBeUndefined();
      expect(preview.ordered).toEqual([]);

      // And the real plan refuses instead of dialing a lane that cannot exist.
      const plan = resolveEgressPlan(providerId, NOW);
      expect(plan.summary.nodes).toBe(0);
      expect(() => plan.attemptAt(0)).toThrow(EgressError);
    } finally {
      warn.mockRestore();
      delete process.env.AIRPORT_CORE;
    }
  });

  /**
   * The binding dialog counts the same way the airport table does (C-1). It used to sum the
   * `health` column on its own, so a core-less airport read `2/2 healthy` in this dialog while
   * the summary said `1 healthy / 1 unsupported` and the plan had one node. `total` keeps
   * counting disabled rows: it describes the airport, not the current selection.
   */
  it('counts healthy nodes with the airport summary rule, disabled rows included in total', () => {
    const { airport, ids } = airpot({ enabled: false }, { enabled: false });

    createNode({
      airportId: airport.id,
      raw: {
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      },
    });
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
      NOW,
    );

    expect(getProviderEgressPublic(providerId, NOW).airports).toEqual([
      { id: airport.id, name: 'Alpha', position: 0, nodeCount: 3, healthy: 0 },
    ]);
    // Enable the two socks5 nodes: one usable, the `vless` one still needs the core.
    for (const id of ids) updateNode(id, { enabled: true });
    expect(getProviderEgressPublic(providerId, NOW).airports).toEqual([
      { id: airport.id, name: 'Alpha', position: 0, nodeCount: 3, healthy: 2 },
    ]);
  });

  it('answers the frozen direct attempt for every call index, bound or not', () => {

    const unbound = resolveEgressPlan(providerId, NOW);
    expect(unbound.mode).toBe('direct');
    expect(unbound.allowDirectFallback).toBe(true);
    expect(unbound.summary).toEqual({ nodes: 0, excluded: {} });
    expect(attemptsOf(unbound, 3)).toEqual(['direct', 'direct', 'direct']);

    putProviderEgress(providerId, { mode: 'direct', airportIds: [], allowDirectFallback: false }, NOW);
    const explicit = resolveEgressPlan(providerId, NOW);
    expect(explicit.mode).toBe('direct');
    // A direct provider never throws, whatever `allowDirectFallback` says.
    expect(attemptsOf(explicit, 2)).toEqual(['direct', 'direct']);
    expect(readProviderEgress(providerId).mode).toBe('direct');
  });

  it('refuses an airport mode with no airport, and an unknown airport', () => {
    expect(() => putProviderEgress(providerId, { mode: 'airport', airportIds: [] }, NOW)).toThrow(
      'mode airport needs at least one airport',
    );
    expect(() =>
      putProviderEgress(providerId, { mode: 'airport', airportIds: ['missing'] }, NOW),
    ).toThrow('unknown airport in the binding');
    expect(() => putProviderEgress('missing-provider', { mode: 'direct' }, NOW)).toThrow(
      'provider not found',
    );
  });
});

describe('mode=airport order and exclusions', () => {
  let providerId: string;

  beforeEach(() => {
    prepareTestEnv();
    providerId = createProvider({
      name: 'Pool',
      protocol: 'openai',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
  });

  it('orders the pool by position, then counts what it excluded', () => {
    const { airport, ids } = airpot({}, {}, {});
    // One disabled node, one unsupported (vless without the core) and one cooling node.
    updateNode(ids[2] as string, { enabled: false });
    createNode({
      airportId: airport.id,
      raw: {
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      },
    });
    recordNodeFailure({ nodeId: ids[1] as string, message: 'tunnel refused', source: 'traffic', now: NOW });

    putProviderEgress(
      providerId,
      { mode: 'airport', strategy: 'failover', airportIds: [airport.id] },
      NOW,
    );
    const plan = resolveEgressPlan(providerId, NOW);

    expect(plan.mode).toBe('airport');
    expect(plan.summary.nodes).toBe(2);
    expect(plan.summary.excluded).toMatchObject({ node_disabled: 1, protocol_unsupported: 1 });
    // The cooling node is reordered, never removed.
    expect(attemptsOf(plan, 2)).toEqual(['HK-0', 'HK-1']);
    expect(plan.allowDirectFallback).toBe(false);

    const preview = previewEgressPlan(providerId, NOW);
    expect(preview.ordered.map((node) => node.name)).toEqual(['HK-0', 'HK-1']);
    expect(preview.strategy).toBe('failover');
    expect(preview.pinnedNodeId).toBeNull();
    expect(preview.pinnedMissing).toBe(false);
    expect(preview.excluded).toMatchObject({ node_disabled: 1, protocol_unsupported: 1 });
  });

  it('counts a disabled airport instead of leaking its nodes into the plan', () => {
    const { airport } = airpot({}, {});
    putProviderEgress(providerId, { mode: 'airport', airportIds: [airport.id] }, NOW);
    updateAirport(airport.id, { enabled: false });

    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.nodes).toBe(0);
    expect(plan.summary.excluded).toMatchObject({ airport_disabled: 1, no_nodes: 1 });
  });
});

describe('the three fallback cases', () => {
  let providerId: string;

  beforeEach(() => {
    prepareTestEnv();
    providerId = createProvider({
      name: 'Pool',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
  });

  it('empty pool x allowDirectFallback=0 throws instead of going direct', () => {
    const { airport } = airpot();
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: false },
      NOW,
    );
    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.nodes).toBe(0);
    expect(plan.allowDirectFallback).toBe(false);
    expect(() => plan.attemptAt(0)).toThrow(EgressError);
    expect(() => plan.attemptAt(0)).toThrow(/no healthy egress node for provider/);
    expect(plan.summary.excluded).not.toHaveProperty('direct_fallback');
  });

  it('empty pool x allowDirectFallback=1 appends one direct attempt and counts it', () => {
    const { airport } = airpot();
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: true },
      NOW,
    );
    const plan = resolveEgressPlan(providerId, NOW);
    expect(attemptsOf(plan, 3)).toEqual(['direct', 'direct', 'direct']);
    expect(plan.summary.excluded).toMatchObject({ no_nodes: 1, direct_fallback: 1 });
  });

  it('non-empty pool that all fails x allowDirectFallback=1 still throws', () => {
    const { airport, ids } = airpot({}, {});
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], allowDirectFallback: true },
      NOW,
    );
    // Every node is dead: the plan still offers nodes, and a caller that exhausts them is
    // told so - it is never quietly upgraded to a direct call.
    for (const nodeId of ids) {
      recordNodeFailure({ nodeId, message: 'tunnel refused', source: 'traffic', now: NOW });
    }
    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.nodes).toBe(2);
    expect(attemptsOf(plan, 2)).toEqual(['HK-0', 'HK-1']);
    expect(plan.attemptAt(5).kind).toBe('node');

    // Draining the plan happens in `sendThroughPlan`; with no node left it throws.
    const drained: EgressPlan = {
      ...plan,
      summary: { nodes: 0, excluded: { node_failed: 2 } },
    };
    expect(() => drained.attemptAt(0)).not.toThrow();
    expect(() => plan.attemptAt(0)).not.toThrow();
    expect(plan.summary.excluded).not.toHaveProperty('direct_fallback');
  });
});

describe('pinnedNodeId', () => {
  let providerId: string;
  let airport: AirportPublic;
  let ids: string[];

  beforeEach(() => {
    prepareTestEnv();
    providerId = createProvider({
      name: 'Pool',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
    const created = airpot({}, {});
    airport = created.airport;
    ids = created.ids;
  });

  it('short-circuits the plan to the pinned node', () => {
    putProviderEgress(
      providerId,
      {
        mode: 'airport',
        strategy: 'failover',
        airportIds: [airport.id],
        pinnedNodeId: ids[1] as string,
      },
      NOW,
    );
    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.nodes).toBe(1);
    // Indexes wrap, so eight credential attempts all use the pinned node.
    expect(attemptsOf(plan, 3)).toEqual(['HK-1', 'HK-1', 'HK-1']);
    expect(previewEgressPlan(providerId, NOW)).toMatchObject({
      pinnedNodeId: ids[1],
      pinnedMissing: false,
    });
    expect(getProviderEgressPublic(providerId, NOW).pinnedNodeName).toBe('HK-1');
  });

  it('falls back to the pool when the pinned node is disabled', () => {
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], pinnedNodeId: ids[1] as string },
      NOW,
    );
    updateNode(ids[1] as string, { enabled: false });

    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.excluded).toMatchObject({ pinned_node_missing: 1 });
    // The pool answered, and its single node is handed out on every call index.
    expect(attemptsOf(plan, 2)).toEqual(['HK-0', 'HK-0']);
    const preview = previewEgressPlan(providerId, NOW);
    expect(preview.pinnedMissing).toBe(true);
    // Never a silent direct call: the pool answered instead.
    expect(attemptsOf(plan, 1)).not.toContain('direct');
  });

  it('falls back to the pool when the pinned node protocol is unsupported', () => {
    const vlessId = createNode({
      airportId: airport.id,
      raw: {
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      },
    }).id;
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], pinnedNodeId: vlessId },
      NOW,
    );

    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.excluded).toMatchObject({ pinned_node_missing: 1 });
    expect(attemptsOf(plan, 2)).toEqual(['HK-0', 'HK-1']);
  });

  /**
   * C-6 follow-up: the pool stopped offering a node whose core is down, but the pin did not
   * - so a pinned `vless` node kept being handed to the dialer (and 503'd) while the preview
   * reported nothing missing. Same rule on both paths now.
   */
  it('falls back to the pool when the pinned node needs a core that is not running', () => {
    const vlessId = createNode({
      airportId: airport.id,
      raw: {
        name: 'VL-1',
        protocol: 'vless',
        server: 'vless.example.invalid',
        port: 443,
        credential: 'uuid',
      },
    }).id;
    process.env.AIRPORT_CORE = 'mihomo';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      putProviderEgress(
        providerId,
        { mode: 'airport', airportIds: [airport.id], pinnedNodeId: vlessId },
        NOW,
      );

      const preview = previewEgressPlan(providerId, NOW);
      expect(preview.pinnedMissing).toBe(true);
      expect(preview.excluded).toMatchObject({ pinned_node_missing: 1, core_unavailable: 1 });
      // The socks5 nodes still answer: the pin falling back is not the pool going away.
      expect(preview.ordered.map((node) => node.name)).toEqual(['HK-0', 'HK-1']);
      expect(attemptsOf(resolveEgressPlan(providerId, NOW), 2)).toEqual(['HK-0', 'HK-1']);
    } finally {
      warn.mockRestore();
      delete process.env.AIRPORT_CORE;
    }
  });

  it('falls back to the pool when the pinned node was deleted (ON DELETE SET NULL)', () => {

    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], pinnedNodeId: ids[1] as string },
      NOW,
    );
    execute('DELETE FROM airport_nodes WHERE id = ?', [ids[1] as string]);

    // The foreign key cleared the pin; the plan is the plain pool again.
    expect(readProviderEgress(providerId).pinnedNodeId).toBeNull();
    expect(resolveEgressPlan(providerId, NOW).summary.nodes).toBe(1);
    expect(previewEgressPlan(providerId, NOW).pinnedMissing).toBe(false);
  });

  it('falls back to the pool when the pinned node airport is disabled', () => {
    putProviderEgress(
      providerId,
      { mode: 'airport', airportIds: [airport.id], pinnedNodeId: ids[0] as string },
      NOW,
    );
    updateAirport(airport.id, { enabled: false });
    const plan = resolveEgressPlan(providerId, NOW);
    expect(plan.summary.excluded).toMatchObject({ pinned_node_missing: 1, airport_disabled: 1 });
    expect(plan.summary.nodes).toBe(0);
    // ... and with no fallback the plan refuses to answer with a direct call.
    expect(() => plan.attemptAt(0)).toThrow(EgressError);
  });

  it('rejects a pin that does not exist when the binding is written', () => {
    expect(() =>
      putProviderEgress(providerId, { mode: 'airport', airportIds: [airport.id], pinnedNodeId: 'nope' }, NOW),
    ).toThrow('unknown pinned node');
  });
});
