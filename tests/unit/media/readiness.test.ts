import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execute } from '@/lib/db';
import { ensureCapabilityCatalog, setCapabilityEnabled } from '@/lib/media/catalog';
import {
  FAILED_PROBE_OUTCOMES,
  READINESS_REASONS,
  computeAllReadiness,
  computeReadiness,
} from '@/lib/media/readiness';
import {
  CAPABILITY_IDS,
  PROBE_OUTCOMES,
  type CapabilityId,
  type ReadinessState,
} from '@/lib/media/types';
import { prepareTestEnv } from '../test-helpers';
import { NOW, makeCapabilityReady, seedCredential, seedProvider } from './caller-fixtures';

/** Counts the aggregate reads the readiness module issues; everything else passes through. */
const selects = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('@/lib/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db')>();
  return {
    ...actual,
    queryAll: ((sql, params, db) => {
      selects.calls.push(sql);
      return actual.queryAll(sql, params, db);
    }) as typeof actual.queryAll,
  };
});

const CAPABILITY: CapabilityId = 'image_search';

beforeEach(() => {
  prepareTestEnv();
  ensureCapabilityCatalog();
  selects.calls.length = 0;
});

function stateOf(capabilityId: CapabilityId = CAPABILITY, now: number = NOW): ReadinessState {
  return computeReadiness(capabilityId, now).state;
}

describe('the six states, in the order of §3.2', () => {
  it('reports off when the capability is switched off, whatever is configured', () => {
    makeCapabilityReady(CAPABILITY);
    setCapabilityEnabled(CAPABILITY, false, 'admin', NOW);
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('off');
    expect(readiness.reason).toBe(READINESS_REASONS.capabilityOff);
  });

  it('reports no_provider when no upstream is enabled', () => {
    expect(computeReadiness(CAPABILITY, NOW)).toMatchObject({
      state: 'no_provider',
      reason: READINESS_REASONS.noProvider,
    });
    const disabled = seedProvider(CAPABILITY, { enabled: false });
    seedCredential(disabled);
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('no_provider');
    expect(readiness.counts).toMatchObject({ providers: 1, enabledProviders: 0, serviceable: 0 });
  });

  it('reports no_credential when an upstream has nothing the traffic may use', () => {
    const provider = seedProvider(CAPABILITY);
    expect(computeReadiness(CAPABILITY, NOW)).toMatchObject({
      state: 'no_credential',
      reason: READINESS_REASONS.noCredential,
    });
    seedCredential(provider, { enabled: false });
    seedCredential(provider, { expiresAt: NOW });
    seedCredential(provider, { expiresAt: NOW - 1 });
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('no_credential');
    expect(readiness.counts).toMatchObject({ credentials: 3, serviceable: 0 });
  });

  it('does not count the credentials of a disabled upstream as serviceable', () => {
    seedCredential(seedProvider(CAPABILITY, { enabled: false }));
    seedProvider(CAPABILITY);
    expect(stateOf()).toBe('no_credential');
  });

  it('counts a credential that expires after now as serviceable', () => {
    seedCredential(seedProvider(CAPABILITY), { expiresAt: NOW + 1 });
    expect(stateOf()).toBe('ready');
  });

  it('reports down when every serviceable credential is persistently bad and cooling', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 60_000 });
    seedCredential(provider, { health: 'exhausted', cooldownUntil: NOW + 1 });
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('down');
    expect(readiness.reason).toBe(READINESS_REASONS.allCredentialsDown);
    expect(readiness.counts).toMatchObject({
      serviceable: 2,
      downCooling: 2,
      awaitingRecheck: 0,
      healthy: 0,
      cooling: 2,
    });
  });

  it('reports degraded when some credentials are bad but one works', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 60_000 });
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('degraded');
    expect(readiness.reason).toBe(READINESS_REASONS.credentialsUnhealthy);
    expect(readiness.counts).toMatchObject({ serviceable: 2, healthy: 1, downCooling: 1 });
  });

  it('reports degraded for a transient cooldown too, and ready once it has passed', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'rate_limited', cooldownUntil: NOW + 30_000 });
    seedCredential(provider);
    expect(stateOf(CAPABILITY, NOW)).toBe('degraded');
    expect(computeReadiness(CAPABILITY, NOW).counts.cooling).toBe(1);
    expect(stateOf(CAPABILITY, NOW + 30_000)).toBe('ready');
  });

  it('reports ready for a pool of healthy and never-checked credentials', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'ok' });
    seedCredential(provider, { health: 'unknown' });
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness).toMatchObject({ state: 'ready', reason: READINESS_REASONS.healthy });
    expect(readiness.counts).toEqual({
      providers: 1,
      enabledProviders: 1,
      credentials: 2,
      serviceable: 2,
      healthy: 2,
      downCooling: 0,
      awaitingRecheck: 0,
      cooling: 0,
    });
  });
});

describe('AC-28: the down / degraded boundary at the end of the cooldown (RV-2)', () => {
  function seedSingleInvalid(cooldownUntil: number): void {
    seedCredential(seedProvider(CAPABILITY), { health: 'invalid', cooldownUntil });
  }

  it('is down one millisecond before the cooldown ends', () => {
    seedSingleInvalid(NOW + 1);
    expect(computeReadiness(CAPABILITY, NOW)).toMatchObject({
      state: 'down',
      reason: READINESS_REASONS.allCredentialsDown,
    });
  });

  it('is degraded, awaiting a re-check, the moment the cooldown ends', () => {
    seedSingleInvalid(NOW);
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness).toMatchObject({
      state: 'degraded',
      reason: READINESS_REASONS.awaitingRecheck,
    });
    expect(readiness.counts).toMatchObject({ downCooling: 0, awaitingRecheck: 1, cooling: 0 });
  });

  it('moves from down to degraded as the clock passes the same cooldown', () => {
    seedSingleInvalid(NOW + 5_000);
    expect(stateOf(CAPABILITY, NOW)).toBe('down');
    expect(stateOf(CAPABILITY, NOW + 4_999)).toBe('down');
    expect(stateOf(CAPABILITY, NOW + 5_000)).toBe('degraded');
    expect(stateOf(CAPABILITY, NOW + 60_000)).toBe('degraded');
  });

  it('treats a persistently bad credential with no cooldown as awaiting a re-check', () => {
    seedCredential(seedProvider(CAPABILITY), { health: 'exhausted', cooldownUntil: null });
    expect(computeReadiness(CAPABILITY, NOW)).toMatchObject({
      state: 'degraded',
      reason: READINESS_REASONS.awaitingRecheck,
    });
  });

  it('is degraded as soon as one persistently bad credential has served its cooldown', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 60_000 });
    seedCredential(provider, { health: 'exhausted', cooldownUntil: NOW - 1 });
    const readiness = computeReadiness(CAPABILITY, NOW);
    expect(readiness.state).toBe('degraded');
    expect(readiness.reason).toBe(READINESS_REASONS.awaitingRecheck);
    expect(readiness.counts).toMatchObject({ downCooling: 1, awaitingRecheck: 1 });
  });

  it('keeps the two buckets summing to the persistently bad total', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 1 });
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW });
    seedCredential(provider, { health: 'exhausted', cooldownUntil: NOW - 5 });
    seedCredential(provider, { health: 'exhausted', cooldownUntil: NOW + 9 });
    seedCredential(provider);
    const { counts } = computeReadiness(CAPABILITY, NOW);
    expect(counts.downCooling + counts.awaitingRecheck).toBe(4);
    expect(counts.downCooling).toBe(2);
    expect(counts.awaitingRecheck).toBe(2);
  });

  it('ignores disabled and expired credentials when judging down', () => {
    const provider = seedProvider(CAPABILITY);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 60_000 });
    seedCredential(provider, { enabled: false });
    seedCredential(provider, { expiresAt: NOW - 1 });
    expect(stateOf()).toBe('down');
  });
});

describe('the latest upstream probe', () => {
  it.each(FAILED_PROBE_OUTCOMES)('degrades a healthy pool on a probe of %s', (outcome) => {
    makeCapabilityReady(CAPABILITY);
    execute('UPDATE capability_providers SET last_test_outcome = ?', [outcome]);
    expect(computeReadiness(CAPABILITY, NOW)).toMatchObject({
      state: 'degraded',
      reason: READINESS_REASONS.lastTestFailed,
    });
  });

  it.each(['ok', 'unverifiable'] as const)('keeps a pool ready on a probe of %s', (outcome) => {
    makeCapabilityReady(CAPABILITY);
    execute('UPDATE capability_providers SET last_test_outcome = ?', [outcome]);
    expect(stateOf()).toBe('ready');
  });

  it('does not degrade a pool that was never probed', () => {
    makeCapabilityReady(CAPABILITY);
    expect(stateOf()).toBe('ready');
  });

  it('counts a failed probe of an enabled upstream only', () => {
    makeCapabilityReady(CAPABILITY);
    seedProvider(CAPABILITY, { enabled: false, lastTestOutcome: 'unreachable' });
    expect(stateOf()).toBe('ready');
  });

  it('treats exactly the outcomes other than ok and unverifiable as failures', () => {
    expect(FAILED_PROBE_OUTCOMES).toEqual(
      PROBE_OUTCOMES.filter((outcome) => outcome !== 'ok' && outcome !== 'unverifiable'),
    );
    expect(FAILED_PROBE_OUTCOMES).toHaveLength(5);
  });

  it('lets a credential problem outrank a probe problem in the reason', () => {
    const provider = seedProvider(CAPABILITY, { lastTestOutcome: 'upstream_error' });
    seedCredential(provider);
    seedCredential(provider, { health: 'invalid', cooldownUntil: NOW + 1_000 });
    expect(computeReadiness(CAPABILITY, NOW).reason).toBe(READINESS_REASONS.credentialsUnhealthy);
  });
});

describe('computeAllReadiness', () => {
  it('answers for all six capabilities independently', () => {
    makeCapabilityReady('ai_image');
    seedProvider('ai_video');
    seedCredential(seedProvider('tts'), { health: 'invalid', cooldownUntil: NOW + 1 });
    setCapabilityEnabled('audio_search', false, 'admin', NOW);
    const all = computeAllReadiness(NOW);
    expect(Object.keys(all).sort()).toEqual([...CAPABILITY_IDS].sort());
    expect(all.ai_image.state).toBe('ready');
    expect(all.ai_video.state).toBe('no_credential');
    expect(all.tts.state).toBe('down');
    expect(all.image_search.state).toBe('no_provider');
    expect(all.video_search.state).toBe('no_provider');
    expect(all.audio_search.state).toBe('off');
  });

  it('agrees with computeReadiness for every capability', () => {
    makeCapabilityReady('ai_image');
    seedProvider('tts', { lastTestOutcome: 'not_entitled' });
    const all = computeAllReadiness(NOW);
    for (const id of CAPABILITY_IDS) {
      expect(all[id]).toEqual(computeReadiness(id, NOW));
    }
  });

  it('reads the database three times for all six capabilities, not six times N', () => {
    for (const id of CAPABILITY_IDS) makeCapabilityReady(id);
    selects.calls.length = 0;
    computeAllReadiness(NOW);
    expect(selects.calls).toHaveLength(3);
  });

  it('reads the database three times for one capability', () => {
    makeCapabilityReady(CAPABILITY);
    selects.calls.length = 0;
    computeReadiness(CAPABILITY, NOW);
    expect(selects.calls).toHaveLength(3);
  });

  it('does not let one capability leak into another', () => {
    makeCapabilityReady('ai_image');
    const all = computeAllReadiness(NOW);
    expect(all.ai_image.counts.serviceable).toBe(1);
    expect(all.tts.counts.serviceable).toBe(0);
    expect(computeReadiness('tts', NOW).counts.providers).toBe(0);
  });
});
