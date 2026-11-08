import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LANE_LEASE_TIMEOUT_MS,
  LANE_QUEUE_LIMIT,
  laneStates,
  leaseLane,
  resetLanes,
  setLaneRuntime,
  type LaneLease,
} from '@/lib/egress/core/lanes';
import { EgressError, type EgressNode } from '@/lib/egress/types';

/**
 * Lane leases for the core engine.
 *
 * A lane's `select` only affects connections created *after* the switch, so the lease
 * covers "make the switch visible and drop the stale pool" and nothing else. The rule that
 * matters: after every switch the lane's generation increases and its agents are
 * invalidated, otherwise the console shows a healthy rotation while every call leaves
 * through the previous node.
 *
 * The `select` call is served by a stubbed global `fetch` (the core API is loopback HTTP),
 * so no socket is opened anywhere in this file.
 */

const LANES = 4;
const API_PORT = 19_090;

function node(name: string): EgressNode {
  return {
    id: `node-${name}`,
    airportId: 'airport-1',
    airportName: 'Alpha',
    name,
    protocol: 'vless',
    server: 'hk.example.invalid',
    port: 443,
    transport: 'tcp',
    security: 'reality',
    sni: null,
    coreName: `ar-core-${name}`,
    engine: 'core',
    enabled: true,
    position: 0,
    health: 'ok',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastLatencyMs: null,
  };
}

/** Every `select` call the lane store makes, in order. */
const switches: Array<{ group: string; proxy: string }> = [];

function stubCoreApi(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const group = decodeURIComponent(String(url).split('/proxies/')[1] ?? '');
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as { name?: string }) : {};
      switches.push({ group, proxy: body.name ?? '' });
      return new Response(null, { status: 204 });
    }),
  );
}

beforeEach(() => {
  switches.length = 0;
  resetLanes();
  stubCoreApi();
  setLaneRuntime({ apiPort: API_PORT, secret: 'core-secret', lanes: LANES });
});

afterEach(() => {
  resetLanes();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('lane lease pool', () => {
  it('creates exactly AIRPORT_CORE_LANES slots on the ports that follow the API port', () => {
    const states = laneStates();
    expect(states).toHaveLength(LANES);
    expect(states.map((state) => state.port)).toEqual([
      API_PORT + 1,
      API_PORT + 2,
      API_PORT + 3,
      API_PORT + 4,
    ]);
    expect(states.map((state) => state.group)).toEqual([
      'aragon-lane-0',
      'aragon-lane-1',
      'aragon-lane-2',
      'aragon-lane-3',
    ]);
    expect(states.every((state) => state.busy === false)).toBe(true);
  });

  it('never lets more than four of eight concurrent requests hold a lane', async () => {
    let active = 0;
    let peak = 0;
    const used = new Set<number>();

    const tasks = Array.from({ length: 8 }, async (_, index) => {
      const lease = await leaseLane(node(`n${index}`));
      active += 1;
      peak = Math.max(peak, active);
      used.add(lease.index);
      // Hold the lane briefly so the workers really overlap.
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      lease.release();
    });

    await Promise.all(tasks);
    expect(peak).toBe(LANES);
    expect(used.size).toBe(LANES);
    expect(laneStates().every((state) => state.busy === false)).toBe(true);
  });

  it('releases the lane as soon as the tunnel exists, not for the whole body', async () => {
    const lease = await leaseLane(node('a'));
    expect(laneStates()[lease.index]?.busy).toBe(true);
    lease.release();
    expect(laneStates()[lease.index]?.busy).toBe(false);

    // Releasing twice must not free a lane somebody else now holds.
    const other = await leaseLane(node('b'));
    lease.release();
    expect(laneStates()[other.index]?.busy).toBe(true);
    other.release();
  });

  it('fails instead of dialing a port nobody listens on when the core is off', async () => {
    resetLanes();
    await expect(leaseLane(node('a'))).rejects.toThrow('the core engine is not running');
  });

  it('refuses a node that has no core name', async () => {
    await expect(leaseLane({ ...node('a'), coreName: null })).rejects.toThrow(
      /has no core name and cannot use a core lane/,
    );
  });

  it('refuses to wait when the core has no usable proxy at all', async () => {
    setLaneRuntime({ apiPort: API_PORT, secret: 'core-secret', lanes: 0 });
    await expect(leaseLane(node('a'))).rejects.toThrow('no core egress lane is available');
  });

  it('rejects a waiter beyond the queue limit and drains the queue on release', async () => {
    // Fill every lane.
    const held: LaneLease[] = [];
    for (let index = 0; index < LANES; index += 1) held.push(await leaseLane(node(`held-${index}`)));

    // These register as waiters synchronously; each releases as soon as it gets a lane, so
    // the queue drains itself once the held leases are handed back.
    const queued = Array.from({ length: LANE_QUEUE_LIMIT }, (_, index) =>
      leaseLane(node(`queued-${index}`)).then((lease) => {
        lease.release();
        return lease;
      }),
    );

    // The pool is full and the queue is at its limit: fail fast instead of queueing.
    await expect(leaseLane(node('overflow'))).rejects.toThrow('no core egress lane is available');

    for (const lease of held) lease.release();
    const drained = await Promise.all(queued);
    expect(drained).toHaveLength(LANE_QUEUE_LIMIT);
    expect(laneStates().every((state) => state.busy === false)).toBe(true);
  });

  it('hands back a lease someone forgot about after 15 s', async () => {
    expect(LANE_LEASE_TIMEOUT_MS).toBe(15_000);
    // Freeze the clock *before* taking the lease. The sweep compares the mocked now against
    // `leasedAt`, so building the mock on the live clock adds however many milliseconds this
    // test already spent and turns "not yet stale" into "already expired" under suite load.
    const startedAt = Date.now();
    const frozenClock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    const lease = await leaseLane(node('a'));
    expect(laneStates()[lease.index]?.busy).toBe(true);

    // Not yet stale: the lane stays busy.
    frozenClock.mockReturnValue(startedAt + LANE_LEASE_TIMEOUT_MS - 1);
    expect(laneStates()[lease.index]?.busy).toBe(true);

    // Past the timeout the sweep takes it back.
    frozenClock.mockReturnValue(startedAt + LANE_LEASE_TIMEOUT_MS + 1);
    expect(laneStates()[lease.index]?.busy).toBe(false);
    lease.release();
    expect(laneStates().every((state) => !state.busy)).toBe(true);
  });
});

describe('lane switching', () => {
  /** One lane keeps "the lane the node is on" unambiguous across leases. */
  beforeEach(() => {
    resetLanes();
    setLaneRuntime({ apiPort: API_PORT, secret: 'core-secret', lanes: 1 });
  });

  it('does not switch a lane that already points at the node', async () => {
    const first = await leaseLane(node('a'));
    first.release();
    expect(switches).toHaveLength(1);
    const generation = laneStates()[0]?.generation;

    const second = await leaseLane(node('a'));
    // The round trip is skipped: no second PUT and no generation bump.
    expect(switches).toHaveLength(1);
    expect(second.generation).toBe(generation);
    second.release();
  });

  it('bumps the generation and drops the lane connections after a switch', async () => {
    const first = await leaseLane(node('a'));
    expect(laneStates()[0]?.nodeId).toBe('ar-core-a');
    const generationA = first.generation;
    first.release();

    const second = await leaseLane(node('b'));
    expect(second.generation).toBe(generationA + 1);
    expect(laneStates()[0]?.nodeId).toBe('ar-core-b');
    expect(switches).toEqual([
      { group: 'aragon-lane-0', proxy: 'ar-core-a' },
      { group: 'aragon-lane-0', proxy: 'ar-core-b' },
    ]);
    second.release();
  });

  it('hands the lane back when the switch itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    );
    const failure = await leaseLane(node('a')).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(EgressError);
    expect((failure as Error).message).toMatch(/core api PUT \/proxies\/aragon-lane-0 answered 500/);
    // A failed switch must not leave the single lane busy forever.
    expect(laneStates()[0]?.busy).toBe(false);
    expect(laneStates()[0]?.nodeId).toBeNull();
  });
});
