import { invalidateLane } from '@/lib/egress/dialer/agent';
import { EgressEngineError, EgressError, type EgressNode } from '@/lib/egress/types';
import { selectCoreProxy } from './api';
import { groupName, lanePort } from './config';

/**
 * Lane leases for the core engine.
 *
 * A lane is one `mixed` listener whose `select` group points at exactly one node at a time.
 * Switching a lane does **not** move connections that already exist - mihomo fixes the
 * outbound when the CONNECT is made - so the lease only covers "make the switch visible and
 * drop the stale pool"; a streaming response must never hold a lane.
 *
 * That gives the correctness rule of the whole feature: after every switch the lane's
 * `generation` increases and its agents are invalidated. Skip that and the rotation looks
 * fine in the console while every call still leaves through the previous node.
 */

const LANE_STORE_KEY = Symbol.for('aragon.egressCoreLanes');

/** Waiters beyond this fail fast; queueing longer than one upstream timeout helps nobody. */
export const LANE_QUEUE_LIMIT = 8;

/** A lane held this long is considered abandoned and is handed back. */
export const LANE_LEASE_TIMEOUT_MS = 15_000;

export interface LaneRuntime {
  apiPort: number;
  secret: string;
  lanes: number;
}

export interface LaneState {
  index: number;
  port: number;
  group: string;
  nodeId: string | null;
  generation: number;
  busy: boolean;
}

export interface LaneLease {
  index: number;
  port: number;
  /** Identifies the lane's configuration; agents are keyed by it. */
  generation: number;
  release(): void;
}

interface LaneSlot {
  index: number;
  port: number;
  group: string;
  /** Core proxy name currently selected, not the node id: that is what mihomo stores. */
  nodeId: string | null;
  generation: number;
  busy: boolean;
  leasedAt: number | null;
}

interface LaneStore {
  runtime: LaneRuntime | null;
  slots: LaneSlot[];
  waiters: Array<() => void>;
  cursor: number;
}

/** One state per process, on `globalThis`, so a hot reload cannot split the lane pool. */
function laneStore(): LaneStore {
  const holder = globalThis as unknown as Record<symbol, LaneStore | undefined>;
  let store = holder[LANE_STORE_KEY];
  if (!store) {
    store = { runtime: null, slots: [], waiters: [], cursor: 0 };
    holder[LANE_STORE_KEY] = store;
  }
  return store;
}

/**
 * Install (or clear) the runtime a lease needs. Called by `process.ts` on start, restart
 * and stop; a cleared runtime makes every later {@link leaseLane} fail instead of dialing a
 * port nobody listens on.
 *
 * A reload (`setLaneRuntime` with a live runtime) **keeps the existing slot objects**: a lease
 * taken by an in-flight request releases into that very object, so rebuilding the array would
 * leave the new slot `busy` for the life of the process (`leasedAt` is null, so the sweep never
 * frees it) and let a second request switch the same lane while the first is still connecting.
 * What a reload does invalidate is the *selection* - mihomo rebuilt its groups, so the cached
 * node name and the lane's pooled connections are stale.
 */
export function setLaneRuntime(runtime: LaneRuntime | null): void {
  const store = laneStore();
  const previous = store.slots;
  store.runtime = runtime;
  store.slots = runtime === null ? [] : buildSlots(runtime, previous);
  if (runtime === null) store.cursor = 0;
  else if (store.cursor >= store.slots.length) store.cursor = 0;
  // Every waiter must re-evaluate: on a stop they all have to fail instead of hanging
  // forever, and on a start they may all get a lane (a reload resets the pool).
  while (store.waiters.length > 0) wakeWaiter(store);
}

/** Keep every slot whose port survives the reload; rebuild the rest from scratch. */
function buildSlots(runtime: LaneRuntime, previous: readonly LaneSlot[]): LaneSlot[] {
  const count = Math.max(0, Math.min(Math.trunc(runtime.lanes), 8));
  const slots: LaneSlot[] = [];
  for (let index = 0; index < count; index += 1) {
    const port = lanePort(runtime.apiPort, index);
    const kept = previous.find((slot) => slot.index === index && slot.port === port);
    if (kept) {
      kept.nodeId = null;
      kept.generation += 1;
      invalidateLane(kept.port);
      slots.push(kept);
      continue;
    }
    slots.push({
      index,
      port,
      group: groupName(index),
      nodeId: null,
      generation: 0,
      busy: false,
      leasedAt: null,
    });
  }
  return slots;
}

/** Snapshot for the status card and the tests; abandoned leases are swept first. */
export function laneStates(): LaneState[] {
  const store = laneStore();
  sweepExpiredLeases(store);
  return store.slots.map((slot) => ({
    index: slot.index,
    port: slot.port,
    group: slot.group,
    nodeId: slot.nodeId,
    generation: slot.generation,
    busy: slot.busy,
  }));
}

/** Forget every lane and wake the waiters (tests, shutdown). */
export function resetLanes(): void {
  setLaneRuntime(null);
}

function wakeWaiter(store: LaneStore): void {
  const next = store.waiters.shift();
  if (next) next();
}

/** The message of anything thrown, for the class of errors where only the text survives. */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function waitForLane(store: LaneStore): Promise<void> {
  return new Promise<void>((resolve) => {
    store.waiters.push(resolve);
  });
}

/** Hand back every lane whose lease outlived its welcome. */
function sweepExpiredLeases(store: LaneStore, now: number = Date.now()): void {
  for (const slot of store.slots) {
    if (!slot.busy || slot.leasedAt === null) continue;
    if (now - slot.leasedAt <= LANE_LEASE_TIMEOUT_MS) continue;
    slot.busy = false;
    slot.leasedAt = null;
    console.warn(`[egress-core] lane ${slot.index} was held for longer than the lease timeout`);
    wakeWaiter(store);
  }
}

function pickFreeSlot(store: LaneStore): LaneSlot | null {
  const count = store.slots.length;
  if (count === 0) return null;
  // Round-robin over the lane indexes: failover-heavy traffic must not always hit lane 0,
  // and the cursor must stay right when only some lanes are free.
  for (let offset = 0; offset < count; offset += 1) {
    const index = (store.cursor + offset) % count;
    const slot = store.slots[index];
    if (slot && !slot.busy) {
      store.cursor = (index + 1) % count;
      return slot;
    }
  }
  return null;
}

function acquireSlot(store: LaneStore): LaneSlot | null {
  sweepExpiredLeases(store);
  const slot = pickFreeSlot(store);
  if (!slot) return null;
  slot.busy = true;
  slot.leasedAt = Date.now();
  return slot;
}

async function waitForSlot(store: LaneStore): Promise<LaneSlot> {
  for (;;) {
    if (!store.runtime) throw new EgressEngineError('the core engine is not running');
    // A core with no usable proxy has no lane at all (the YAML cannot declare an empty
    // select group), so waiting would hang until the request times out.
    if (store.slots.length === 0) {
      throw new EgressEngineError('no core egress lane is available');
    }
    const slot = acquireSlot(store);
    if (slot) return slot;
    if (store.waiters.length >= LANE_QUEUE_LIMIT) {
      throw new EgressEngineError('no core egress lane is available');
    }
    await waitForLane(store);
  }
}

/**
 * Point one lane at `coreName` and make the change visible to the dialer.
 *
 * Selecting a node the lane already uses is skipped: the round trip would be wasted and the
 * generation bump would throw away a pool that is still correct.
 */
async function pointLaneAt(
  slot: LaneSlot,
  coreName: string,
  runtime: LaneRuntime,
): Promise<void> {
  if (slot.nodeId === coreName) return;
  await selectCoreProxy(slot.group, coreName, {
    port: runtime.apiPort,
    secret: runtime.secret,
  });
  slot.nodeId = coreName;
  slot.generation += 1;
  invalidateLane(slot.port);
}

function makeLease(store: LaneStore, slot: LaneSlot): LaneLease {
  let released = false;
  return {
    index: slot.index,
    port: slot.port,
    generation: slot.generation,
    release: () => {
      if (released) return;
      released = true;
      slot.busy = false;
      slot.leasedAt = null;
      wakeWaiter(store);
    },
  };
}

/**
 * Take a lane that is already pointed at `node`.
 *
 * @throws EgressError when the core is not running, the node has no `core_name`, the lane
 * switch fails, or more than {@link LANE_QUEUE_LIMIT} callers are already waiting.
 */
export async function leaseLane(node: EgressNode): Promise<LaneLease> {
  const store = laneStore();
  const runtime = store.runtime;
  if (!runtime) throw new EgressEngineError('the core engine is not running');
  const coreName = node.coreName?.trim();
  if (!coreName) {
    throw new EgressError(`node ${node.id} has no core name and cannot use a core lane`);
  }
  const slot = await waitForSlot(store);
  try {
    await pointLaneAt(slot, coreName, runtime);
  } catch (error) {
    slot.busy = false;
    slot.leasedAt = null;
    wakeWaiter(store);
    // The switch is the Clash API's answer, not the node's: a refused or unreachable core
    // API says nothing about whether the node can carry traffic.
    throw error instanceof EgressEngineError
      ? error
      : new EgressEngineError(reasonOf(error));
  }
  return makeLease(store, slot);
}

export { groupName, lanePort };
