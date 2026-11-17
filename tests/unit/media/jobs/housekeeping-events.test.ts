import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import { runSchedulerBeat } from '@/lib/media/jobs/scheduler';
import {
  EVENTS_PER_PROVIDER_MAX,
  EVENTS_RETENTION_DAYS,
} from '@/lib/provider-credentials/validation';
import { closeWorld, openWorld, type GatewayWorld } from '../gateway/gateway-fixtures';

/**
 * W3-5 f (D-33): the hourly beat applies the timeline's retention rules to every scope, so the
 * 30 day / 5000 row ceiling also holds for a deleted upstream and for a quiet one.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 5, 1, 12, 0, 0);
const STALE = NOW - (EVENTS_RETENTION_DAYS + 1) * DAY_MS;

function insertEvent(id: string, providerId: string, createdAt: number): void {
  execute(
    `INSERT INTO capability_events (id, capability_id, provider_id, kind, actor, created_at)
     VALUES (?, 'ai_image', ?, 'provider_updated', 'user:a', ?)`,
    [id, providerId, createdAt],
  );
}

/** The events this file wrote (the world's own setup writes a few more under another actor). */
function eventIds(): string[] {
  return queryAll<{ id: string }>(
    "SELECT id FROM capability_events WHERE actor = 'user:a' ORDER BY id",
  ).map((row) => row.id);
}

describe('the hourly beat and the event timeline', () => {
  let world: GatewayWorld;

  beforeEach(() => {
    world = openWorld();
    // The scheduler keeps its state on globalThis; a fresh beat must count as "an hour has passed".
    (globalThis as Record<string, unknown>).__aragonMediaJobScheduler = undefined;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).__aragonMediaJobScheduler = undefined;
    closeWorld(world);
  });

  it('removes_stale_events_of_an_upstream_that_was_deleted', async () => {
    insertEvent('stale-1', 'deleted-upstream', STALE);
    insertEvent('stale-2', 'deleted-upstream', STALE);
    insertEvent('fresh-1', 'deleted-upstream', NOW - DAY_MS);

    await runSchedulerBeat(NOW);

    expect(eventIds()).toEqual(['fresh-1']);
  });

  it('caps_a_scope_nobody_writes_to_at_five_thousand_events', async () => {
    for (let index = 0; index < EVENTS_PER_PROVIDER_MAX + 3; index += 1) {
      insertEvent(`quiet-${String(index).padStart(5, '0')}`, 'quiet-upstream', NOW - 1_000 + index);
    }

    await runSchedulerBeat(NOW);

    const left = eventIds();
    expect(left).toHaveLength(EVENTS_PER_PROVIDER_MAX);
    // The three oldest went.
    expect(left).not.toContain('quiet-00000');
    expect(left).toContain('quiet-00003');
  });

  it('prunes_once_an_hour_and_not_on_every_beat', async () => {
    await runSchedulerBeat(NOW);
    insertEvent('stale-late', 'deleted-upstream', STALE);

    await runSchedulerBeat(NOW + 60_000);
    expect(eventIds()).toEqual(['stale-late']);

    await runSchedulerBeat(NOW + HOUR_MS);
    expect(eventIds()).toEqual([]);
  });
});
