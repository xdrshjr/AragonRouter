import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute, queryAll, withTransaction } from '@/lib/db';
import { ProviderValidationError } from '@/lib/media/errors';
import {
  CAPABILITY_EVENT_KINDS,
  CAPABILITY_SYSTEM_ACTORS,
  EVENT_PRUNE_EVERY_WRITES,
  appendCapabilityEvent,
  listCapabilityEvents,
  pruneCapabilityEvents,
} from '@/lib/media/credentials/events';
import {
  EVENTS_PER_PROVIDER_MAX,
  EVENTS_RETENTION_DAYS,
  EVENT_DETAIL_MAX,
} from '@/lib/provider-credentials/validation';
import { NOW, resetMediaPool } from '../pool-fixtures';

const DAY_MS = 24 * 60 * 60 * 1000;

function insertRaw(providerId: string, count: number, createdAt: (index: number) => number): void {
  withTransaction(() => {
    for (let index = 0; index < count; index += 1) {
      execute(
        `INSERT INTO capability_events (id, capability_id, provider_id, kind, actor, created_at)
         VALUES (?, 'ai_image', ?, 'provider_updated', 'user:a', ?)`,
        [`raw-${providerId}-${index}`, providerId, createdAt(index)],
      );
    }
  });
}

function countFor(providerId: string): number {
  return queryAll('SELECT id FROM capability_events WHERE provider_id = ?', [providerId]).length;
}

describe('appendCapabilityEvent', () => {
  beforeEach(() => resetMediaPool());

  it('writes_a_provider_level_event_with_empty_credential_and_label_defaults', () => {
    appendCapabilityEvent({
      capabilityId: 'ai_image',
      providerId: 'p1',
      kind: 'provider_created',
      actor: 'user:admin-1',
      now: NOW,
    });

    expect(listCapabilityEvents({ providerId: 'p1' }).data).toEqual([
      {
        id: expect.any(String),
        capabilityId: 'ai_image',
        providerId: 'p1',
        credentialId: '',
        label: '',
        kind: 'provider_created',
        fromHealth: null,
        toHealth: null,
        status: null,
        detail: null,
        actor: 'user:admin-1',
        createdAt: new Date(NOW).toISOString(),
      },
    ]);
  });

  it('files_a_capability_level_event_under_an_empty_provider_id', () => {
    appendCapabilityEvent({ capabilityId: 'tts', kind: 'capability_toggled', actor: 'user:a', now: NOW });

    expect(listCapabilityEvents({ capabilityId: 'tts' }).data[0]).toMatchObject({
      providerId: '',
      kind: 'capability_toggled',
    });
  });

  it('scrubs_secrets_key_shaped_tokens_and_bearer_values_from_the_detail', () => {
    appendCapabilityEvent({
      capabilityId: 'ai_image',
      providerId: 'p1',
      kind: 'credential_tested',
      detail:
        'sent sk-live-abcdefghijklmnopqrstuv and Bearer abcdef0123456789xyz and my-own-secret-42 back',
      secrets: ['my-own-secret-42'],
      actor: 'system:probe',
      now: NOW,
    });

    const detail = listCapabilityEvents({ providerId: 'p1' }).data[0]?.detail ?? '';
    expect(detail).not.toContain('abcdefghijklmnopqrstuv');
    expect(detail).not.toContain('abcdef0123456789xyz');
    expect(detail).not.toContain('my-own-secret-42');
    expect(detail).toContain('[redacted]');
  });

  it('flattens_whitespace_and_clips_the_detail_and_the_label', () => {
    appendCapabilityEvent({
      capabilityId: 'ai_image',
      providerId: 'p1',
      kind: 'health_changed',
      label: 'L'.repeat(200),
      detail: `line one\n\n  line   two ${'z'.repeat(500)}`,
      actor: 'system:traffic',
      now: NOW,
    });

    const event = listCapabilityEvents({ providerId: 'p1' }).data[0];
    expect(event?.label).toHaveLength(64);
    expect(event?.detail).toHaveLength(EVENT_DETAIL_MAX);
    expect(event?.detail?.startsWith('line one line two ')).toBe(true);
  });

  it('never_throws_when_the_write_fails_and_only_warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      execute('DROP TABLE capability_events');

      expect(() =>
        appendCapabilityEvent({
          capabilityId: 'ai_image',
          kind: 'provider_updated',
          actor: 'user:a',
          now: NOW,
        }),
      ).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('accepts_exactly_the_fourteen_documented_kinds', () => {
    expect([...CAPABILITY_EVENT_KINDS].sort()).toEqual(
      [
        'health_changed',
        'credential_added',
        'credential_updated',
        'credential_removed',
        'credential_tested',
        'provider_created',
        'provider_updated',
        'provider_removed',
        'provider_tested',
        'capability_toggled',
        'grant_changed',
        'quota_changed',
        'alert_sent',
        'alert_failed',
      ].sort(),
    );
  });

  it('names_the_alerting_subsystem_as_a_system_actor', () => {
    expect(CAPABILITY_SYSTEM_ACTORS.alerts).toBe('system:alerts');
  });

  it('lists_the_two_alert_kinds_through_the_kind_filter_and_refuses_unknown_ones', () => {
    resetMediaPool();
    for (const kind of ['alert_sent', 'alert_failed'] as const) {
      appendCapabilityEvent({
        capabilityId: 'ai_image',
        providerId: 'p1',
        kind,
        actor: CAPABILITY_SYSTEM_ACTORS.alerts,
        detail: 'pool.low HTTP 200',
        now: NOW,
      });
    }

    const sent = listCapabilityEvents({ providerId: 'p1', kind: 'alert_sent' }).data;
    expect(sent.map((event) => [event.kind, event.actor])).toEqual([
      ['alert_sent', 'system:alerts'],
    ]);
    expect(listCapabilityEvents({ kind: 'alert_failed' }).data).toHaveLength(1);
    expect(() => listCapabilityEvents({ kind: 'alert_skipped' })).toThrow(ProviderValidationError);
  });
});

describe('pruning the timeline', () => {
  beforeEach(() => resetMediaPool());

  it('keeps_only_the_newest_five_thousand_events_of_an_upstream', () => {
    insertRaw('busy', EVENTS_PER_PROVIDER_MAX + 25, (index) => NOW + index);
    insertRaw('quiet', 3, (index) => NOW + index);

    const removed = pruneCapabilityEvents({ providerId: 'busy', capabilityId: 'ai_image' }, NOW + 10_000);

    expect(removed).toBe(25);
    expect(countFor('busy')).toBe(EVENTS_PER_PROVIDER_MAX);
    expect(countFor('quiet')).toBe(3);
    // The oldest went: the survivor with the lowest timestamp is event number 25.
    const oldest = queryAll<{ created_at: number }>(
      'SELECT MIN(created_at) AS created_at FROM capability_events WHERE provider_id = ?',
      ['busy'],
    )[0];
    expect(Number(oldest?.created_at)).toBe(NOW + 25);
  });

  it('drops_events_older_than_thirty_days', () => {
    insertRaw('p1', 2, () => NOW - (EVENTS_RETENTION_DAYS + 1) * DAY_MS);
    insertRaw('p1-recent', 1, () => NOW - DAY_MS);
    execute("UPDATE capability_events SET provider_id = 'p1' WHERE provider_id = 'p1-recent'");

    const removed = pruneCapabilityEvents({ providerId: 'p1', capabilityId: 'ai_image' }, NOW);

    expect(removed).toBe(2);
    expect(countFor('p1')).toBe(1);
  });

  it('prunes_in_the_background_every_two_hundred_writes', () => {
    insertRaw('p1', 1, () => NOW - (EVENTS_RETENTION_DAYS + 5) * DAY_MS);
    (globalThis as Record<symbol, unknown>)[Symbol.for('aragon.capabilityEventState')] = undefined;

    for (let index = 0; index < EVENT_PRUNE_EVERY_WRITES - 1; index += 1) {
      appendCapabilityEvent({
        capabilityId: 'ai_image',
        providerId: 'p1',
        kind: 'provider_updated',
        actor: 'user:a',
        now: NOW,
      });
    }
    expect(countFor('p1')).toBe(EVENT_PRUNE_EVERY_WRITES);

    appendCapabilityEvent({
      capabilityId: 'ai_image',
      providerId: 'p1',
      kind: 'provider_updated',
      actor: 'user:a',
      now: NOW,
    });

    // The stale row went with the 200th write; the 200 fresh ones stayed.
    expect(countFor('p1')).toBe(EVENT_PRUNE_EVERY_WRITES);
  });
});

describe('listCapabilityEvents', () => {
  beforeEach(() => {
    resetMediaPool();
    for (let index = 0; index < 5; index += 1) {
      appendCapabilityEvent({
        capabilityId: 'ai_image',
        providerId: 'p1',
        credentialId: index % 2 === 0 ? 'c-even' : 'c-odd',
        kind: index === 4 ? 'credential_removed' : 'credential_added',
        actor: 'user:a',
        now: NOW + index * 1000,
      });
    }
    appendCapabilityEvent({
      capabilityId: 'tts',
      providerId: 'p2',
      kind: 'provider_created',
      actor: 'user:a',
      now: NOW,
    });
  });

  it('lists_newest_first_and_pages_without_overlap', () => {
    const first = listCapabilityEvents({ providerId: 'p1', limit: 2 });
    const second = listCapabilityEvents({ providerId: 'p1', limit: 2, cursor: first.nextCursor });
    const third = listCapabilityEvents({ providerId: 'p1', limit: 2, cursor: second.nextCursor });

    expect(first.data.map((event) => event.createdAt)).toEqual([
      new Date(NOW + 4000).toISOString(),
      new Date(NOW + 3000).toISOString(),
    ]);
    const ids = [...first.data, ...second.data, ...third.data].map((event) => event.id);
    expect(new Set(ids).size).toBe(5);
    expect(third.nextCursor).toBeNull();
  });

  it('filters_by_upstream_capability_credential_and_kind', () => {
    expect(listCapabilityEvents({ capabilityId: 'tts' }).data).toHaveLength(1);
    expect(listCapabilityEvents({ providerId: 'p1', credentialId: 'c-even' }).data).toHaveLength(3);
    expect(listCapabilityEvents({ providerId: 'p1', kind: 'credential_removed' }).data).toHaveLength(1);
    expect(listCapabilityEvents({ providerId: 'nobody' }).data).toEqual([]);
  });

  it.each([
    ['an unknown kind', { kind: 'rebooted' }, 'kind'],
    ['a zero limit', { limit: 0 }, 'limit'],
    ['a huge limit', { limit: 5000 }, 'limit'],
    ['a garbage cursor', { cursor: '%%%' }, 'cursor'],
    ['a cursor of the wrong shape', { cursor: Buffer.from('{"a":1}').toString('base64url') }, 'cursor'],
  ])('rejects_%s_naming_the_field', (_label, options, field) => {
    try {
      listCapabilityEvents({ providerId: 'p1', ...options });
      throw new Error('expected a validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderValidationError);
      expect((error as ProviderValidationError).field).toBe(field);
    }
  });
});
