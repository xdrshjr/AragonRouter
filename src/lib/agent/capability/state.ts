import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { CapabilitySource } from '@/lib/agent/capability/types';
import type { CapabilityId, MediaFailureCode } from '@/lib/media/types';

/** What one task still owes the Agent: the capabilities judged necessary and the reminders spent. */
export interface TaskLedger {
  hash: string;
  startedTurn: number;
  ids: CapabilityId[];
  note: string | null;
  source: CapabilitySource;
  reminders: number;
  lastReminderTurn: number;
  /* ---- round 3 (spec CG 4.5) ---- */
  /** Failure actions already spent on this task: at most 1 escalate, 3 wait, 1 terminal. */
  escalations: number;
  waits: number;
  terminal: boolean;
  /** `retry` actions already spent on this task: the counter that replaces a mute (spec CG 4.7). */
  retries: number;
  /**
   * The `tool_use_id`s a `retry` line was already written for. A client that replays the same
   * `tool_result` must not get the same sentence again (`AC-CG-11`), and unlike `wait` this action
   * does not mute, so the replay guard is the id plus `retries`.
   */
  retriedResultIds: string[];
  /** The media error code this task last answered (`null`: none since the card). */
  lastError: MediaFailureCode | null;
  /** Reminders are muted until this turn (a `wait` action buys silence). */
  mutedUntilTurn: number;
}

/** What the gateway already told one conversation (spec CA 5.11). */
export interface CapabilityState {
  shown: Partial<Record<CapabilityId, { atMs: number; turn: number }>>;
  /** Capabilities whose continuation hints are still being sent, up to this assistant turn. */
  sticky: { ids: CapabilityId[]; untilTurn: number } | null;
  /** How many times a pass was re-sent after it expired (bounded per conversation). */
  refreshes: number;
  /** The task ledger (round 2): present from the card that opened the task until it is called. */
  task: TaskLedger | null;
  /** The latest task arrival; every arrival replaces it, so a stale answer can be told apart. */
  arrival: { hash: string; turn: number } | null;
  /** The last task that received the deterministic menu (`null`: none). One menu per task hash. */
  menu: { hash: string; atMs: number; turn: number } | null;
}

interface Slot {
  state: CapabilityState;
  touchedAt: number;
}

function fresh(): CapabilityState {
  return { shown: {}, sticky: null, refreshes: 0, task: null, arrival: null, menu: null };
}

function copyOf(state: CapabilityState): CapabilityState {
  return {
    shown: { ...state.shown },
    sticky: state.sticky ? { ids: [...state.sticky.ids], untilTurn: state.sticky.untilTurn } : null,
    refreshes: state.refreshes,
    task: state.task
      ? { ...state.task, ids: [...state.task.ids], retriedResultIds: [...state.task.retriedResultIds] }
      : null,
    arrival: state.arrival ? { ...state.arrival } : null,
    menu: state.menu ? { ...state.menu } : null,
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
