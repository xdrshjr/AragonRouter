import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import {
  previewCapabilityCredentialOrder,
  selectCapabilityCredentialOrder,
} from '@/lib/media/credentials/selection';
import { noteAttempt } from '@/lib/provider-credentials/rate-window';
import {
  NOW,
  addCredential,
  createImageProvider,
  createSearchProvider,
  patchCredential,
  resetMediaPool,
} from '../pool-fixtures';

function cursorOf(providerId: string): number {
  const row = queryOne<{ key_cursor: number }>(
    'SELECT key_cursor FROM capability_providers WHERE id = ?',
    [providerId],
  );
  return Number(row?.key_cursor);
}

function orderOf(providerId: string, labels: Map<string, string>, now = NOW): string[] {
  return selectCapabilityCredentialOrder(providerId, now).map((stub) => labels.get(stub.id) ?? '?');
}

function seedPool(providerId: string, tags: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const tag of tags) labels.set(addCredential(providerId, tag).id, tag);
  return labels;
}

describe('capability credential order', () => {
  beforeEach(() => resetMediaPool());

  it('orders_a_failover_pool_by_position', () => {
    const provider = createImageProvider();
    const labels = seedPool(provider.id, ['a', 'b', 'c']);

    expect(orderOf(provider.id, labels)).toEqual(['a', 'b', 'c']);
  });

  it('leaves_out_disabled_and_expired_credentials_without_touching_them', () => {
    const provider = createImageProvider();
    const a = addCredential(provider.id, 'a');
    const b = addCredential(provider.id, 'b');
    const c = addCredential(provider.id, 'c');
    patchCredential(a.id, { enabled: 0 });
    patchCredential(b.id, { expires_at: NOW - 1 });
    const labels = new Map([[c.id, 'c']]);

    expect(orderOf(provider.id, labels)).toEqual(['c']);
    // Moving the expiry out brings the key back: nothing was rewritten.
    patchCredential(b.id, { expires_at: NOW + 3_600_000 });
    expect(selectCapabilityCredentialOrder(provider.id, NOW).map((stub) => stub.id)).toEqual([
      b.id,
      c.id,
    ]);
  });

  it('places_normal_then_observation_then_cooling_keys', () => {
    const provider = createImageProvider();
    const labels = seedPool(provider.id, ['cool-late', 'dead-recovered', 'fine', 'cool-soon']);
    const [coolLate, deadRecovered, , coolSoon] = [...labels.keys()];
    patchCredential(coolLate as string, { health: 'rate_limited', cooldown_until: NOW + 120_000 });
    // Persistently bad but the cooldown is over: tried after every normal key, before cooling.
    patchCredential(deadRecovered as string, { health: 'invalid', cooldown_until: NOW - 1 });
    patchCredential(coolSoon as string, { health: 'error', cooldown_until: NOW + 30_000 });

    expect(orderOf(provider.id, labels)).toEqual(['fine', 'dead-recovered', 'cool-soon', 'cool-late']);
  });

  it('still_serves_a_pool_that_is_entirely_cooling', () => {
    const provider = createImageProvider();
    const labels = seedPool(provider.id, ['a', 'b']);
    for (const id of labels.keys()) {
      patchCredential(id, { health: 'rate_limited', cooldown_until: NOW + 60_000 });
    }

    expect(orderOf(provider.id, labels)).toHaveLength(2);
  });

  it('holds_a_key_at_its_soft_rpm_cap_behind_the_healthy_ones', () => {
    const provider = createImageProvider();
    const labels = seedPool(provider.id, ['capped', 'free']);
    const cappedId = [...labels.keys()][0] as string;
    patchCredential(cappedId, { rpm_limit: 2 });
    noteAttempt(cappedId, NOW);
    noteAttempt(cappedId, NOW);

    expect(orderOf(provider.id, labels)).toEqual(['free', 'capped']);
  });

  it('advances_the_round_robin_cursor_once_per_request_whatever_the_pool_size', () => {
    const provider = createImageProvider({ keyStrategy: 'round-robin' });
    const labels = seedPool(provider.id, ['a', 'b', 'c']);

    expect(orderOf(provider.id, labels)).toEqual(['a', 'b', 'c']);
    expect(cursorOf(provider.id)).toBe(1);
    expect(orderOf(provider.id, labels)).toEqual(['b', 'c', 'a']);
    expect(orderOf(provider.id, labels)).toEqual(['c', 'a', 'b']);
    expect(cursorOf(provider.id)).toBe(3);
  });

  it('keeps_a_separate_cursor_per_upstream', () => {
    const first = createImageProvider({ name: 'First', keyStrategy: 'round-robin' });
    const second = createImageProvider({ name: 'Second', keyStrategy: 'round-robin' });
    seedPool(first.id, ['a', 'b']);
    seedPool(second.id, ['c', 'd']);

    selectCapabilityCredentialOrder(first.id, NOW);
    selectCapabilityCredentialOrder(first.id, NOW);
    selectCapabilityCredentialOrder(second.id, NOW);

    expect([cursorOf(first.id), cursorOf(second.id)]).toEqual([2, 1]);
  });

  it('does_not_advance_the_cursor_when_no_key_is_in_the_normal_tier', () => {
    const provider = createImageProvider({ keyStrategy: 'round-robin' });
    const labels = seedPool(provider.id, ['a', 'b']);
    for (const id of labels.keys()) {
      patchCredential(id, { health: 'invalid', cooldown_until: NOW + 60_000 });
    }

    selectCapabilityCredentialOrder(provider.id, NOW);

    expect(cursorOf(provider.id)).toBe(0);
  });

  it('previews_the_next_order_without_moving_the_cursor', () => {
    const provider = createImageProvider({ keyStrategy: 'round-robin' });
    const labels = seedPool(provider.id, ['a', 'b', 'c']);

    const preview = previewCapabilityCredentialOrder(provider.id, NOW).map((stub) => labels.get(stub.id));
    expect(preview).toEqual(['a', 'b', 'c']);
    expect(previewCapabilityCredentialOrder(provider.id, NOW)).toHaveLength(3);
    expect(cursorOf(provider.id)).toBe(0);
  });

  it('never_writes_the_cursor_for_failover_or_random', () => {
    const failover = createImageProvider({ name: 'F', keyStrategy: 'failover' });
    const random = createImageProvider({ name: 'R', keyStrategy: 'random' });
    seedPool(failover.id, ['a', 'b']);
    const randomLabels = seedPool(random.id, ['c', 'd', 'e']);

    selectCapabilityCredentialOrder(failover.id, NOW);
    const shuffled = selectCapabilityCredentialOrder(random.id, NOW, () => 0).map(
      (stub) => randomLabels.get(stub.id),
    );

    expect([cursorOf(failover.id), cursorOf(random.id)]).toEqual([0, 0]);
    expect(shuffled).toHaveLength(3);
    expect([...shuffled].sort()).toEqual(['c', 'd', 'e']);
  });

  it('answers_an_empty_order_for_an_unknown_upstream', () => {
    expect(selectCapabilityCredentialOrder('missing', NOW)).toEqual([]);
    expect(previewCapabilityCredentialOrder('missing', NOW)).toEqual([]);
  });

  it('does_not_mix_pools_of_different_upstreams', () => {
    const image = createImageProvider();
    const search = createSearchProvider();
    const imageLabels = seedPool(image.id, ['img']);
    seedPool(search.id, ['vid']);

    expect(orderOf(image.id, imageLabels)).toEqual(['img']);
    expect(selectCapabilityCredentialOrder(search.id, NOW)).toHaveLength(1);
  });
});
