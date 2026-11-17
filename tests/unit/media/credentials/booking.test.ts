import { beforeEach, describe, expect, it } from 'vitest';
import {
  bookCapabilityOutcome,
  recordCapabilityCheck,
  resetCapabilityHealth,
} from '@/lib/media/credentials/booking';
import { getCredential } from '@/lib/media/credentials/repository';
import {
  EXHAUSTED_COOLDOWN_STEPS_MS,
  FAILURE_DEBOUNCE_MS,
  INVALID_COOLDOWN_STEPS_MS,
  LAST_ERROR_MAX,
  TRANSIENT_COOLDOWN_STEPS_MS,
} from '@/lib/provider-credentials/health';
import type { CredentialVerdict } from '@/lib/provider-credentials/health';
import {
  NOW,
  addCredential,
  createImageProvider,
  readEvents,
  readRawCredential,
  resetMediaPool,
} from '../pool-fixtures';

const SECOND = 1000;

function failure(kind: 'invalid' | 'exhausted' | 'rate_limited' | 'error', extra = {}): CredentialVerdict {
  return { kind, status: 429, message: `${kind} upstream`, ...extra };
}

describe('bookCapabilityOutcome', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
    credentialId = addCredential(providerId, 'one').id;
  });

  function book(verdict: CredentialVerdict, now: number = NOW, source: 'traffic' | 'probe' = 'traffic') {
    return bookCapabilityOutcome({ credentialId, verdict, source, now });
  }

  function row() {
    const stored = getCredential(credentialId);
    if (!stored) throw new Error('the credential vanished');
    return stored;
  }

  it('clears_the_cooldown_and_the_failure_streak_on_success', () => {
    book(failure('rate_limited'));
    expect(row().cooldown_until).not.toBeNull();

    const result = book({ kind: 'ok', status: 200, message: null }, NOW + 60 * SECOND);

    expect(result).toEqual({ changed: true, from: 'rate_limited', to: 'ok' });
    expect(row()).toMatchObject({
      health: 'ok',
      consecutive_failures: 0,
      cooldown_until: null,
      last_error: null,
      last_success_at: NOW + 60 * SECOND,
      success_count: 1,
      failure_count: 1,
    });
  });

  it('climbs_the_transient_ladder_30s_2min_5min_and_stays_there', () => {
    const steps: number[] = [];
    let at = NOW;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      book(failure('rate_limited'), at);
      steps.push(Number(row().cooldown_until) - at);
      // Past the debounce window but still inside the cooldown, so every failure escalates.
      at += FAILURE_DEBOUNCE_MS + SECOND;
    }

    expect(steps).toEqual([
      TRANSIENT_COOLDOWN_STEPS_MS[0],
      TRANSIENT_COOLDOWN_STEPS_MS[1],
      TRANSIENT_COOLDOWN_STEPS_MS[2],
      TRANSIENT_COOLDOWN_STEPS_MS[2],
    ]);
    expect(row().consecutive_failures).toBe(4);
  });

  it.each([
    ['invalid', INVALID_COOLDOWN_STEPS_MS],
    ['exhausted', EXHAUSTED_COOLDOWN_STEPS_MS],
    ['error', TRANSIENT_COOLDOWN_STEPS_MS],
  ] as const)('uses_the_%s_cooldown_ladder', (kind, ladder) => {
    book(failure(kind));
    const first = Number(row().cooldown_until) - NOW;
    book(failure(kind), NOW + FAILURE_DEBOUNCE_MS + SECOND);
    const second = Number(row().cooldown_until) - (NOW + FAILURE_DEBOUNCE_MS + SECOND);

    expect([first, second]).toEqual([ladder[0], ladder[1]]);
    expect(row().health).toBe(kind);
  });

  it('honours_a_retry_after_for_a_rate_limit', () => {
    book(failure('rate_limited', { retryAfterMs: 90 * SECOND }));

    expect(Number(row().cooldown_until)).toBe(NOW + 90 * SECOND);
  });

  it('counts_a_burst_of_failures_inside_five_seconds_once', () => {
    book(failure('error'), NOW);
    book(failure('error'), NOW + 1 * SECOND);
    book(failure('error'), NOW + 2 * SECOND);

    // One step of the ladder, not three; the lifetime failure counter still sees all three.
    expect(row().consecutive_failures).toBe(1);
    expect(row().failure_count).toBe(3);
    expect(Number(row().cooldown_until)).toBe(NOW + 2 * SECOND + TRANSIENT_COOLDOWN_STEPS_MS[0]!);
    // Anchored at the first failure of the burst.
    expect(row().last_failure_at).toBe(NOW);
  });

  it.each(['model_denied', 'request', 'aborted'] as const)(
    'books_nothing_for_%s',
    (kind) => {
      book(failure('rate_limited'));
      const before = readRawCredential(credentialId);
      const eventsBefore = readEvents(providerId).length;

      const result = book({ kind, status: 400, message: 'the key is not at fault' }, NOW + 99 * SECOND);

      expect(result).toEqual({ changed: false, from: 'rate_limited', to: 'rate_limited' });
      expect(readRawCredential(credentialId)).toEqual(before);
      expect(readEvents(providerId)).toHaveLength(eventsBefore);
    },
  );

  it('appends_one_health_changed_event_per_change_and_none_for_a_repeat', () => {
    book(failure('invalid'), NOW);
    book(failure('invalid'), NOW + 10 * SECOND);
    book({ kind: 'ok', status: 200, message: null }, NOW + 20 * SECOND);

    const changes = readEvents(providerId).filter((event) => event.kind === 'health_changed');
    expect(changes.map((event) => [event.from_health, event.to_health])).toEqual([
      ['unknown', 'invalid'],
      ['invalid', 'ok'],
    ]);
    expect(changes[0]).toMatchObject({
      credential_id: credentialId,
      capability_id: 'ai_image',
      actor: 'system:traffic',
      status: 429,
    });
  });

  it('attributes_a_probe_change_to_the_probe_subsystem_or_the_given_actor', () => {
    bookCapabilityOutcome({
      credentialId,
      verdict: failure('invalid'),
      source: 'probe',
      now: NOW,
    });
    bookCapabilityOutcome({
      credentialId,
      verdict: { kind: 'ok', status: 200, message: null },
      source: 'probe',
      now: NOW + 10 * SECOND,
      actor: 'user:admin-9',
    });

    const actors = readEvents(providerId)
      .filter((event) => event.kind === 'health_changed')
      .map((event) => event.actor);
    expect(actors).toEqual(['system:probe', 'user:admin-9']);
  });

  it('keeps_a_secret_out_of_last_error_and_the_event', () => {
    const secret = 'sk-live-super-secret-key-0123456789';
    book({
      kind: 'invalid',
      status: 401,
      message: `bad key ${secret} / Bearer abcdef0123456789xyz / key_abcdefghijklmnopqrstuv`,
    });
    bookCapabilityOutcome({
      credentialId,
      verdict: { kind: 'error', status: 500, message: `echoed ${secret}` },
      source: 'traffic',
      secrets: [secret],
      now: NOW + 60 * SECOND,
    });

    const lastError = row().last_error ?? '';
    expect(lastError).not.toContain(secret);
    const stored = JSON.stringify([readRawCredential(credentialId), readEvents(providerId)]);
    expect(stored).not.toContain('super-secret');
    expect(stored).not.toContain('abcdef0123456789xyz');
    expect(stored).not.toContain('key_abcdefghijklmnopqrstuv');
  });

  it('clips_last_error_to_its_limit', () => {
    book({ kind: 'error', status: 500, message: 'x'.repeat(LAST_ERROR_MAX * 3) });

    expect(row().last_error).toHaveLength(LAST_ERROR_MAX);
  });

  it('leaves_the_lifetime_counters_to_traffic_when_a_probe_books', () => {
    bookCapabilityOutcome({
      credentialId,
      verdict: { kind: 'ok', status: 200, message: null },
      source: 'probe',
      now: NOW,
      check: { outcome: 'ok', latencyMs: 42 },
    });
    bookCapabilityOutcome({
      credentialId,
      verdict: failure('rate_limited'),
      source: 'probe',
      now: NOW + 10 * SECOND,
      check: { outcome: 'rate_limited', latencyMs: 55 },
    });

    expect(row()).toMatchObject({
      success_count: 0,
      failure_count: 0,
      last_used_at: null,
      last_checked_at: NOW + 10 * SECOND,
      last_check_latency_ms: 55,
      last_check_outcome: 'rate_limited',
      health: 'rate_limited',
    });
  });

  it('counts_traffic_in_the_lifetime_counters_and_last_used', () => {
    book({ kind: 'ok', status: 200, message: null });

    expect(row()).toMatchObject({ success_count: 1, last_used_at: NOW, last_checked_at: null });
  });

  it('reads_a_credential_deleted_mid_flight_as_unchanged_without_throwing', () => {
    expect(
      bookCapabilityOutcome({
        credentialId: 'deleted-meanwhile',
        verdict: failure('invalid'),
        source: 'traffic',
        now: NOW,
      }),
    ).toEqual({ changed: false, from: 'unknown', to: 'unknown' });
  });
});

describe('recordCapabilityCheck and resetCapabilityHealth', () => {
  let providerId: string;
  let credentialId: string;

  beforeEach(() => {
    resetMediaPool();
    providerId = createImageProvider().id;
    credentialId = addCredential(providerId, 'one').id;
    bookCapabilityOutcome({
      credentialId,
      verdict: { kind: 'rate_limited', status: 429, message: 'slow down' },
      source: 'traffic',
      now: NOW,
    });
  });

  it('moves_only_the_three_last_check_columns', () => {
    const before = readRawCredential(credentialId);

    recordCapabilityCheck({
      credentialId,
      check: { outcome: 'not_entitled', latencyMs: 31 },
      now: NOW + 7 * SECOND,
    });

    const after = readRawCredential(credentialId);
    const changed = Object.keys(after).filter((column) => after[column] !== before[column]);
    expect(changed.sort()).toEqual(
      ['last_check_latency_ms', 'last_check_outcome', 'last_checked_at'].sort(),
    );
    expect(after).toMatchObject({
      last_checked_at: NOW + 7 * SECOND,
      last_check_latency_ms: 31,
      last_check_outcome: 'not_entitled',
      health: 'rate_limited',
    });
  });

  it('forgets_health_cooldown_and_last_result_on_reset', () => {
    expect(resetCapabilityHealth([credentialId], NOW + SECOND)).toBe(1);

    expect(getCredential(credentialId)).toMatchObject({
      health: 'unknown',
      consecutive_failures: 0,
      cooldown_until: null,
      last_error: null,
      last_status: null,
      updated_at: NOW + SECOND,
    });
    expect(resetCapabilityHealth([], NOW)).toBe(0);
  });
});
