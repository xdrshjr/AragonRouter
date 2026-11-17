import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll, withTransaction } from '@/lib/db';
import { pruneAllCapabilityEvents } from '@/lib/media/credentials/events';
import {
  EVENTS_PER_PROVIDER_MAX,
  EVENTS_RETENTION_DAYS,
} from '@/lib/provider-credentials/validation';
import { NOW, resetMediaPool } from '../pool-fixtures';

/**
 * W3-5 f (D-33): the 30 day / 5000 row ceiling holds for every scope of the timeline, not only
 * for the ones still being written to. The prune on write only visits the scope it just wrote,
 * so an upstream that was deleted, or that nothing happens to any more, kept its rows for good.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE = NOW - (EVENTS_RETENTION_DAYS + 1) * DAY_MS;

function insertRaw(
  scope: { providerId: string; capabilityId?: string; tag?: string },
  count: number,
  createdAt: (index: number) => number,
): void {
  const capabilityId = scope.capabilityId ?? 'ai_image';
  const tag = scope.tag ?? 'a';
  withTransaction(() => {
    for (let index = 0; index < count; index += 1) {
      execute(
        `INSERT INTO capability_events (id, capability_id, provider_id, kind, actor, created_at)
         VALUES (?, ?, ?, 'provider_updated', 'user:a', ?)`,
        [
          `raw-${tag}-${capabilityId}-${scope.providerId}-${index}`,
          capabilityId,
          scope.providerId,
          createdAt(index),
        ],
      );
    }
  });
}

function countFor(providerId: string, capabilityId = 'ai_image'): number {
  return queryAll(
    'SELECT id FROM capability_events WHERE provider_id = ? AND capability_id = ?',
    [providerId, capabilityId],
  ).length;
}

describe('pruneAllCapabilityEvents', () => {
  beforeEach(() => {
    resetMediaPool();
  });

  it('prunes_the_events_of_an_upstream_that_no_longer_exists', () => {
    // No capability_providers row was ever created for this id: it is a deleted upstream.
    insertRaw({ providerId: 'deleted-upstream', tag: 'stale' }, 4, () => STALE);
    insertRaw({ providerId: 'deleted-upstream', tag: 'fresh' }, 2, (index) => NOW - index);

    const removed = pruneAllCapabilityEvents(NOW);

    expect(removed).toBe(4);
    expect(countFor('deleted-upstream')).toBe(2);
  });

  it('caps_a_quiet_scope_at_five_thousand_rows', () => {
    const total = EVENTS_PER_PROVIDER_MAX + 30;
    insertRaw({ providerId: 'quiet' }, total, (index) => NOW - 1_000 + index);

    const removed = pruneAllCapabilityEvents(NOW);

    expect(removed).toBe(30);
    expect(countFor('quiet')).toBe(EVENTS_PER_PROVIDER_MAX);
  });

  it('visits_every_scope_and_judges_each_one_on_its_own', () => {
    insertRaw({ providerId: 'p1', capabilityId: 'ai_image' }, 3, () => STALE);
    insertRaw({ providerId: 'p1', capabilityId: 'tts' }, 2, () => NOW);
    insertRaw({ providerId: 'p2', capabilityId: 'ai_image' }, 1, () => STALE);
    insertRaw({ providerId: 'p2', capabilityId: 'tts' }, 5, () => STALE);

    const removed = pruneAllCapabilityEvents(NOW);

    expect(removed).toBe(3 + 1 + 5);
    expect(countFor('p1', 'ai_image')).toBe(0);
    expect(countFor('p1', 'tts')).toBe(2);
    expect(countFor('p2', 'ai_image')).toBe(0);
    expect(countFor('p2', 'tts')).toBe(0);
  });

  it('prunes_the_capability_level_scope_that_has_no_upstream_id', () => {
    insertRaw({ providerId: '', capabilityId: 'tts' }, 3, () => STALE);

    expect(pruneAllCapabilityEvents(NOW)).toBe(3);
    expect(countFor('', 'tts')).toBe(0);
  });

  it('leaves_fresh_scopes_alone_and_a_second_run_does_nothing', () => {
    insertRaw({ providerId: 'fresh' }, 5, (index) => NOW - index);
    insertRaw({ providerId: 'old' }, 2, () => STALE);

    expect(pruneAllCapabilityEvents(NOW)).toBe(2);
    expect(pruneAllCapabilityEvents(NOW)).toBe(0);
    expect(countFor('fresh')).toBe(5);
  });

  it('does_nothing_on_an_empty_timeline', () => {
    expect(pruneAllCapabilityEvents(NOW)).toBe(0);
  });
});
