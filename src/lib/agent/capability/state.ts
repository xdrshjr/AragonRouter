import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { CapabilityId } from '@/lib/media/types';

/** What the gateway already told one conversation (spec CA 5.11). */
export interface CapabilityState {
  shown: Partial<Record<CapabilityId, { atMs: number; turn: number }>>;
  /** Capabilities whose continuation hints are still being sent, up to this assistant turn. */
  sticky: { ids: CapabilityId[]; untilTurn: number } | null;
  /** How many times a pass was re-sent after it expired (bounded per conversation). */
  refreshes: number;
}

interface Slot {
  state: CapabilityState;
  touchedAt: number;
}

function fresh(): CapabilityState {
  return { shown: {}, sticky: null, refreshes: 0 };
}

function copyOf(state: CapabilityState): CapabilityState {
  return {
    shown: { ...state.shown },
    sticky: state.sticky ? { ids: [...state.sticky.ids], untilTurn: state.sticky.untilTurn } : null,
    refreshes: state.refreshes,
  };
}

/**
 * Per-conversation memory of which cards were shown. LRU bounded with a TTL; it is a separate
 * store so the reflection state keeps its shape. Losing an entry only means the next hit sends
 * a full card again, which is harmless.
 */
export class CapabilityStateStore {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly capacity: number = AGENT_LIMITS.conversationStateCap,
    private readonly ttlMs: number = AGENT_LIMITS.conversationStateTtlMs,
  ) {}

  get(key: string, now: number = Date.now()): CapabilityState {
    const slot = this.slots.get(key);
    if (!slot || now - slot.touchedAt > this.ttlMs) return fresh();
    return copyOf(slot.state);
  }

  update(key: string, patch: Partial<CapabilityState>, now: number = Date.now()): CapabilityState {
    const next: CapabilityState = { ...this.get(key, now), ...patch };
    this.slots.delete(key);
    this.slots.set(key, { state: next, touchedAt: now });
    while (this.slots.size > this.capacity) {
      const oldest = this.slots.keys().next().value;
      if (oldest === undefined) break;
      this.slots.delete(oldest);
    }
    return copyOf(next);
  }

  clear(): void {
    this.slots.clear();
  }

  get size(): number {
    return this.slots.size;
  }
}

let shared = new CapabilityStateStore();

export function capabilityStates(): CapabilityStateStore {
  return shared;
}

export function resetCapabilityStatesForTests(): CapabilityStateStore {
  shared = new CapabilityStateStore();
  return shared;
}
