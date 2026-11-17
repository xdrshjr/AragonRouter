import { beforeEach, describe, expect, it } from 'vitest';
import { CapabilityNotFoundError } from '@/lib/media/errors';
import { updateProvider } from '@/lib/media/providers/crud';
import {
  countProviders,
  getProvider,
  isProviderNameTaken,
  listEnabledProviders,
  listProviderPoolSummaries,
  listProviders,
  parseProviderParams,
  requireProvider,
  setProviderLastLive,
  touchProviderLastTest,
} from '@/lib/media/providers/repository';
import {
  ADMIN_CONTEXT,
  NOW,
  addCredential,
  createImageProvider,
  createSearchProvider,
  patchCredential,
  resetMediaPool,
} from '../pool-fixtures';

describe('upstream reads', () => {
  beforeEach(() => resetMediaPool());

  it('lists_upstreams_by_capability_then_position', () => {
    const b = createImageProvider({ name: 'B' });
    createImageProvider({ name: 'A' });
    const search = createSearchProvider();
    updateProvider(b.id, { position: 1 }, ADMIN_CONTEXT);

    expect(listProviders('ai_image').map((row) => row.name)).toEqual(['A', 'B']);
    expect(listProviders().map((row) => row.name)).toEqual(['A', 'B', search.name]);
    expect(countProviders('ai_image')).toBe(2);
    expect(countProviders('tts')).toBe(0);
  });

  it('offers_only_enabled_upstreams_to_traffic_in_position_order', () => {
    createImageProvider({ name: 'First' });
    createImageProvider({ name: 'Off', enabled: false });
    createImageProvider({ name: 'Third' });

    expect(listEnabledProviders('ai_image').map((row) => row.name)).toEqual(['First', 'Third']);
    expect(listEnabledProviders('tts')).toEqual([]);
  });

  it('finds_name_clashes_ignoring_case_and_excluding_self', () => {
    const row = createImageProvider({ name: 'Seedream' });

    expect(isProviderNameTaken('ai_image', 'SEEDREAM')).toBe(true);
    expect(isProviderNameTaken('ai_image', 'SEEDREAM', row.id)).toBe(false);
    expect(isProviderNameTaken('tts', 'Seedream')).toBe(false);
  });

  it('requires_an_existing_upstream', () => {
    const row = createImageProvider();

    expect(requireProvider(row.id).id).toBe(row.id);
    expect(getProvider('missing')).toBeUndefined();
    expect(() => requireProvider('missing')).toThrow(CapabilityNotFoundError);
  });

  it('degrades_unreadable_params_to_an_empty_object_instead_of_failing_a_list', () => {
    const row = createImageProvider();

    expect(parseProviderParams({ params_json: '{"defaultModel":"x"}' })).toEqual({ defaultModel: 'x' });
    for (const broken of ['not json', '[1,2]', 'null', '"text"']) {
      expect(parseProviderParams({ params_json: broken })).toEqual({});
    }
    expect(parseProviderParams(row)).toHaveProperty('defaultModel');
  });
});

describe('pool summaries and test records', () => {
  beforeEach(() => resetMediaPool());

  it('counts_every_upstream_pool_in_one_aggregate_with_one_definition_per_state', () => {
    const busy = createImageProvider({ name: 'Busy' });
    const idle = createImageProvider({ name: 'Idle' });
    const healthy = addCredential(busy.id, 'healthy');
    const cooling = addCredential(busy.id, 'cooling');
    const downCooling = addCredential(busy.id, 'down-cooling');
    const awaiting = addCredential(busy.id, 'awaiting');
    const disabled = addCredential(busy.id, 'disabled');
    const expired = addCredential(busy.id, 'expired');
    patchCredential(cooling.id, { health: 'rate_limited', cooldown_until: NOW + 60_000 });
    patchCredential(downCooling.id, { health: 'invalid', cooldown_until: NOW + 60_000 });
    patchCredential(awaiting.id, { health: 'exhausted', cooldown_until: NOW - 1 });
    patchCredential(disabled.id, { enabled: 0 });
    patchCredential(expired.id, { expires_at: NOW - 1 });
    expect(healthy.id).toBeTruthy();

    const summaries = listProviderPoolSummaries(NOW);

    expect(summaries.get(busy.id)).toEqual({
      total: 6,
      enabled: 5,
      disabled: 1,
      expired: 1,
      serviceable: 4,
      available: 2,
      healthy: 1,
      cooling: 2,
      downCooling: 1,
      awaitingRecheck: 1,
      invalid: 1,
      exhausted: 1,
      failed: 2,
    });
    // An upstream with no credential is absent, not zero rows.
    expect(summaries.has(idle.id)).toBe(false);
  });

  it('stores_a_probe_result_on_the_upstream', () => {
    const row = createImageProvider();

    touchProviderLastTest({
      providerId: row.id,
      outcome: 'not_entitled',
      latencyMs: 87,
      reason: 'not entitled',
      now: NOW + 5,
    });

    expect(getProvider(row.id)).toMatchObject({
      last_test_outcome: 'not_entitled',
      last_test_at: NOW + 5,
      last_test_latency_ms: 87,
      last_test_reason: 'not entitled',
    });
  });

  it('stores_a_live_test_result_on_the_upstream', () => {
    const row = createImageProvider();

    setProviderLastLive({ providerId: row.id, ok: true, now: NOW + 9 });
    expect(getProvider(row.id)).toMatchObject({ last_live_ok: 1, last_live_at: NOW + 9 });
    setProviderLastLive({ providerId: row.id, ok: false, now: NOW + 10 });
    expect(getProvider(row.id)).toMatchObject({ last_live_ok: 0, last_live_at: NOW + 10 });
  });

  it('ignores_a_test_record_for_an_upstream_deleted_meanwhile', () => {
    expect(() => {
      touchProviderLastTest({ providerId: 'missing', outcome: 'ok', latencyMs: 1 });
      setProviderLastLive({ providerId: 'missing', ok: true });
    }).not.toThrow();

    expect(listProviders()).toEqual([]);
  });
});
