import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, queryOne } from '@/lib/db';
import { createAirport, deleteAirport } from '@/lib/egress/airports/crud';
import {
  getProviderEgressPublic,
  previewEgressPlan,
  putProviderEgress,
  readProviderEgress,
  resolveEgressPlan,
} from '@/lib/egress/binding';
import { createNode } from '@/lib/egress/nodes/crud';
import { EgressError } from '@/lib/egress/types';
import type { EgressOwner, EgressPlan } from '@/lib/egress/types';
import { createProvider } from '@/lib/providers';
import { createImageProvider, NOW, resetMediaPool } from './pool-fixtures';

/**
 * The egress owner dimension (spec §5.12, WP-5, AC-13): the same binding algorithm serves
 * the text gateway and the media capabilities from two fixed table pairs. A bare string
 * must keep meaning "LLM provider" so the twenty-odd existing call sites do not change.
 */

function makeAirport(nodeCount: number): { airportId: string; nodeIds: string[] } {
  const airport = createAirport({
    name: 'Alpha',
    subscriptionUrl: 'https://sub.example.invalid/link?token=fake',
  });
  const nodeIds = Array.from({ length: nodeCount }, (_, index) =>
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
  return { airportId: airport.id, nodeIds };
}

function nodeNameOf(plan: EgressPlan, index: number): string {
  const attempt = plan.attemptAt(index);
  return attempt.kind === 'direct' ? 'direct' : attempt.node.name;
}

function countRows(table: string): number {
  const row = queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`);
  return Number(row?.total ?? 0);
}

describe('egress owner kinds', () => {
  let llmProviderId: string;
  let capabilityProviderId: string;

  beforeEach(() => {
    resetMediaPool();
    llmProviderId = createProvider({
      name: 'Text',
      protocol: 'anthropic',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
    capabilityProviderId = createImageProvider().id;
  });

  it('reads_a_bare_string_as_an_llm_provider', () => {
    const { airportId, nodeIds } = makeAirport(1);
    putProviderEgress(
      llmProviderId,
      { mode: 'airport', airportIds: [airportId], pinnedNodeId: nodeIds[0] },
      NOW,
    );

    const viaString = readProviderEgress(llmProviderId);
    const viaObject = readProviderEgress({ kind: 'llm', id: llmProviderId });
    expect(viaObject).toEqual(viaString);
    expect(viaString.mode).toBe('airport');
    expect(nodeNameOf(resolveEgressPlan(llmProviderId, NOW), 0)).toBe('HK-0');
    expect(nodeNameOf(resolveEgressPlan({ kind: 'llm', id: llmProviderId }, NOW), 0)).toBe(
      'HK-0',
    );
  });

  it('keeps_capability_bindings_in_their_own_tables', () => {
    const { airportId } = makeAirport(2);
    putProviderEgress(
      { kind: 'capability', id: capabilityProviderId },
      { mode: 'airport', airportIds: [airportId], strategy: 'failover' },
      NOW,
    );

    expect(countRows('capability_provider_egress')).toBe(1);
    expect(countRows('capability_provider_egress_airports')).toBe(1);
    expect(countRows('provider_egress')).toBe(0);
    expect(countRows('provider_egress_airports')).toBe(0);
    // The same id read as an LLM provider is a different (unbound, direct) owner.
    expect(readProviderEgress(capabilityProviderId).mode).toBe('direct');
    expect(readProviderEgress({ kind: 'capability', id: capabilityProviderId }).mode).toBe(
      'airport',
    );
  });

  it('plans_a_capability_pool_with_the_same_algorithm', () => {
    const { airportId } = makeAirport(2);
    const owner: EgressOwner = { kind: 'capability', id: capabilityProviderId };
    putProviderEgress(owner, { mode: 'airport', airportIds: [airportId], strategy: 'failover' }, NOW);

    const plan = resolveEgressPlan(owner, NOW);
    expect(plan.mode).toBe('airport');
    expect(plan.summary.nodes).toBe(2);
    expect([0, 1, 2].map((index) => nodeNameOf(plan, index))).toEqual(['HK-0', 'HK-1', 'HK-0']);
    const preview = previewEgressPlan(owner, NOW);
    expect(preview.providerId).toBe(capabilityProviderId);
    expect(preview.ordered.map((node) => node.name)).toEqual(['HK-0', 'HK-1']);
  });

  it('describes_a_capability_binding_publicly_without_node_addresses', () => {
    const { airportId } = makeAirport(1);
    const owner: EgressOwner = { kind: 'capability', id: capabilityProviderId };
    putProviderEgress(owner, { mode: 'airport', airportIds: [airportId] }, NOW);

    const view = getProviderEgressPublic(owner, NOW);
    expect(view.providerId).toBe(capabilityProviderId);
    expect(view.airports).toEqual([
      { id: airportId, name: 'Alpha', position: 0, nodeCount: 1, healthy: 1 },
    ]);
    expect(JSON.stringify(view)).not.toContain('example.invalid');
  });

  it('refuses_an_empty_pool_without_direct_fallback_for_a_capability_owner', () => {
    const { airportId } = makeAirport(0);
    const owner: EgressOwner = { kind: 'capability', id: capabilityProviderId };
    const view = putProviderEgress(owner, { mode: 'airport', airportIds: [airportId] }, NOW);

    // allow_direct_fallback is off unless asked for: never a quiet fall back to the server IP.
    expect(view.allowDirectFallback).toBe(false);
    const plan = resolveEgressPlan(owner, NOW);
    expect(plan.allowDirectFallback).toBe(false);
    expect(() => plan.attemptAt(0)).toThrow(EgressError);
    expect(() => plan.attemptAt(0)).toThrow(/capability provider/);
  });

  it('falls_back_to_direct_only_when_the_binding_allows_it', () => {
    const { airportId } = makeAirport(0);
    const owner: EgressOwner = { kind: 'capability', id: capabilityProviderId };
    putProviderEgress(
      owner,
      { mode: 'airport', airportIds: [airportId], allowDirectFallback: true },
      NOW,
    );

    expect(nodeNameOf(resolveEgressPlan(owner, NOW), 0)).toBe('direct');
  });

  it('keeps_the_llm_error_wording_for_a_bare_string', () => {
    const { airportId } = makeAirport(0);
    putProviderEgress(llmProviderId, { mode: 'airport', airportIds: [airportId] }, NOW);

    const plan = resolveEgressPlan(llmProviderId, NOW);
    expect(() => plan.attemptAt(0)).toThrow(`no healthy egress node for provider "${llmProviderId}"`);
  });

  it('rejects_a_binding_for_a_missing_owner_in_either_plane', () => {
    expect(() => putProviderEgress({ kind: 'capability', id: 'missing' }, {}, NOW)).toThrow(
      'capability provider not found',
    );
    expect(() => putProviderEgress('missing', {}, NOW)).toThrow('provider not found');
    // An LLM id is not a capability upstream, and the other way round.
    expect(() => putProviderEgress({ kind: 'capability', id: llmProviderId }, {}, NOW)).toThrow(
      'capability provider not found',
    );
    expect(() => putProviderEgress(capabilityProviderId, {}, NOW)).toThrow('provider not found');
  });

  it('refuses_an_unknown_owner_kind_before_any_sql_is_built', () => {
    const forged = { kind: 'airports; DROP TABLE airports', id: 'x' } as unknown as EgressOwner;

    expect(() => readProviderEgress(forged)).toThrow('unknown egress owner kind');
    expect(() => resolveEgressPlan(forged, NOW)).toThrow('unknown egress owner kind');
    expect(countRows('airports')).toBeGreaterThanOrEqual(0);
  });
});

describe('deleteAirport and capability bindings (RV-8)', () => {
  let capabilityProviderId: string;

  beforeEach(() => {
    resetMediaPool();
    capabilityProviderId = createImageProvider().id;
  });

  function bindWithPin(airportId: string, pinnedNodeId: string): void {
    putProviderEgress(
      { kind: 'capability', id: capabilityProviderId },
      { mode: 'airport', airportIds: [airportId], pinnedNodeId },
      NOW,
    );
  }

  it('removes_the_binding_rows_and_clears_the_pin_of_a_capability_upstream', () => {
    const { airportId, nodeIds } = makeAirport(1);
    bindWithPin(airportId, nodeIds[0] as string);

    deleteAirport(airportId);

    expect(countRows('capability_provider_egress_airports')).toBe(0);
    const binding = queryOne<{ pinned_node_id: string | null }>(
      'SELECT pinned_node_id FROM capability_provider_egress WHERE provider_id = ?',
      [capabilityProviderId],
    );
    expect(binding?.pinned_node_id).toBeNull();
    expect(readProviderEgress({ kind: 'capability', id: capabilityProviderId }).airports).toEqual(
      [],
    );
  });

  it('does_not_depend_on_foreign_keys_being_enforced', () => {
    // `PRAGMA foreign_keys` is best effort on some builds: with it off, only the explicit
    // statements in deleteAirport stand between a deleted airport and a dangling binding.
    execute('PRAGMA foreign_keys = OFF');
    const { airportId, nodeIds } = makeAirport(1);
    bindWithPin(airportId, nodeIds[0] as string);

    deleteAirport(airportId);

    const dangling = queryAll(
      'SELECT airport_id FROM capability_provider_egress_airports WHERE airport_id = ?',
      [airportId],
    );
    expect(dangling).toEqual([]);
    const pinned = queryOne<{ pinned_node_id: string | null }>(
      'SELECT pinned_node_id FROM capability_provider_egress WHERE provider_id = ?',
      [capabilityProviderId],
    );
    expect(pinned?.pinned_node_id).toBeNull();
  });

  it('leaves_the_bindings_of_other_airports_alone', () => {
    const doomed = makeAirport(1);
    const keeper = createAirport({
      name: 'Beta',
      subscriptionUrl: 'https://sub.example.invalid/other?token=fake',
    });
    putProviderEgress(
      { kind: 'capability', id: capabilityProviderId },
      { mode: 'airport', airportIds: [doomed.airportId, keeper.id] },
      NOW,
    );

    deleteAirport(doomed.airportId);

    expect(readProviderEgress({ kind: 'capability', id: capabilityProviderId }).airports).toEqual([
      { id: keeper.id, position: 1 },
    ]);
  });

  it('still_cleans_the_llm_bindings_it_always_did', () => {
    const llmId = createProvider({
      name: 'Text',
      protocol: 'openai',
      baseUrl: 'https://upstream.example.invalid',
    }).id;
    const { airportId, nodeIds } = makeAirport(1);
    putProviderEgress(
      llmId,
      { mode: 'airport', airportIds: [airportId], pinnedNodeId: nodeIds[0] },
      NOW,
    );

    deleteAirport(airportId);

    expect(countRows('provider_egress_airports')).toBe(0);
    expect(readProviderEgress(llmId).pinnedNodeId).toBeNull();
  });
});
