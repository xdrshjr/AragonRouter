import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PATROL_HEARTBEAT_MS,
  isPatrolSchedulerRunning,
  shouldStartPatrol,
  startPatrolFromEnvironment,
  startPatrolScheduler,
  stopPatrolScheduler,
} from '@/lib/provider-credentials/patrol-scheduler';
import { prepareTestEnv } from '../test-helpers';

beforeEach(() => {
  prepareTestEnv();
  vi.useFakeTimers();
});

afterEach(() => {
  stopPatrolScheduler();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('patrol scheduler', () => {
  it('keeps exactly one timer when started repeatedly', async () => {
    const tick = vi.fn(async () => undefined);
    startPatrolScheduler({ tick });
    startPatrolScheduler({ tick });
    startPatrolScheduler({ tick });
    expect(isPatrolSchedulerRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(PATROL_HEARTBEAT_MS);
    expect(tick).toHaveBeenCalledTimes(1);
    stopPatrolScheduler();
    expect(isPatrolSchedulerRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(PATROL_HEARTBEAT_MS * 3);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('survives a failing round and runs again on the next heartbeat', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tick = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(undefined);
    startPatrolScheduler({ tick });
    await vi.advanceTimersByTimeAsync(PATROL_HEARTBEAT_MS * 2);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('does not start a second round while one is still running', async () => {
    let release: () => void = () => undefined;
    const tick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    startPatrolScheduler({ tick, heartbeatMs: 1_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tick).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it('starts only on a Node server that is not building and has not opted out', () => {
    const node = { NEXT_RUNTIME: 'nodejs' } as unknown as NodeJS.ProcessEnv;
    expect(shouldStartPatrol(node)).toBe(true);
    expect(shouldStartPatrol({ ...node, NEXT_RUNTIME: 'edge' })).toBe(false);
    expect(shouldStartPatrol({ NEXT_PHASE: 'phase-production-build' } as unknown as NodeJS.ProcessEnv)).toBe(
      false,
    );
    expect(shouldStartPatrol({ ...node, NEXT_PHASE: 'phase-production-build' })).toBe(false);
  });

  it('honours CREDENTIAL_PATROL=off and starts from the environment otherwise', () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('NEXT_PHASE', '');
    // The heartbeat also drives the pool alerts and the airport patrol, so it only stays
    // off when all three are off.
    vi.stubEnv('CREDENTIAL_PATROL', 'off');
    vi.stubEnv('POOL_ALERTS', 'off');
    vi.stubEnv('AIRPORT_PATROL', 'off');
    expect(startPatrolFromEnvironment()).toBe(false);
    expect(isPatrolSchedulerRunning()).toBe(false);
    // AC-16: silencing the airport patrol alone must NOT stop the credential patrol.
    vi.stubEnv('CREDENTIAL_PATROL', 'on');
    expect(
      shouldStartPatrol({
        NEXT_RUNTIME: 'nodejs',
        CREDENTIAL_PATROL: 'on',
        AIRPORT_PATROL: 'off',
      } as unknown as NodeJS.ProcessEnv),
    ).toBe(true);
    expect(shouldStartPatrol()).toBe(true);
    vi.stubEnv('CREDENTIAL_PATROL', 'off');
    vi.stubEnv('POOL_ALERTS', '');
    expect(shouldStartPatrol()).toBe(true);
    vi.stubEnv('CREDENTIAL_PATROL', '');
    expect(startPatrolFromEnvironment()).toBe(true);
    expect(isPatrolSchedulerRunning()).toBe(true);
  });
});
