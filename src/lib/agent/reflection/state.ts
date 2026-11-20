import { AGENT_LIMITS } from '@/lib/agent/limits';

export interface ConversationState {
  reviews: number;
  lastReviewTurn: number;
  lastLearnTurn: number;
  inFlight: boolean;
}

interface Slot {
  state: ConversationState;
  touchedAt: number;
}

function fresh(): ConversationState {
  return { reviews: 0, lastReviewTurn: 0, lastLearnTurn: 0, inFlight: false };
}

/**
 * Per-conversation counters (review count, last review/learn turn, single-flight), LRU
 * bounded with a TTL. Losing an entry only restarts counting from zero: bounded and harmless.
 */
export class ConversationStateStore {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly capacity: number = AGENT_LIMITS.conversationStateCap,
    private readonly ttlMs: number = AGENT_LIMITS.conversationStateTtlMs,
  ) {}

  /** A copy of the state; unknown or expired keys read as a fresh state. */
  get(key: string, now: number = Date.now()): ConversationState {
    const slot = this.slots.get(key);
    if (!slot || now - slot.touchedAt > this.ttlMs) return fresh();
    return { ...slot.state };
  }

  update(
    key: string,
    patch: Partial<ConversationState>,
    now: number = Date.now(),
  ): ConversationState {
    const next = { ...this.get(key, now), ...patch };
    this.slots.delete(key);
    this.slots.set(key, { state: next, touchedAt: now });
    while (this.slots.size > this.capacity) {
      const oldest = this.slots.keys().next().value;
      if (oldest === undefined) break;
      this.slots.delete(oldest);
    }
    return { ...next };
  }

  clear(): void {
    this.slots.clear();
  }

  get size(): number {
    return this.slots.size;
  }
}

let shared = new ConversationStateStore();

export function conversationStates(): ConversationStateStore {
  return shared;
}

export function resetConversationStatesForTests(): ConversationStateStore {
  shared = new ConversationStateStore();
  return shared;
}
