/**
 * The handoff between two turns (spec GW §2.1, §2.7.1 stale check).
 *
 * Between the turn that decided "you are on node 3" and the turn that injects it sits a whole
 * request, which may never reach the upstream. So the decision is parked - and put back if the
 * request failed - exactly like a pending review (`reflection/pending.ts`) or a pending need.
 *
 * The `arrivalHash` is what makes "put back" safe: if the conversation was rewritten in the
 * meantime, the parked node no longer describes the same task, and restoring it would inject
 * step 4 of a workflow the user abandoned. A mismatched hash abandons the run instead.
 */
import { GRAPH_LIMITS } from '@/lib/agent/graph/limits';

export interface PendingGraph {
  conversationKey: string;
  workflowId: string;
  workflowTitle: string;
  runId: string;
  nodeId: string;
  /** The conversation state this decision was taken for (`capabilityStates().arrival.hash`). */
  arrivalHash: string | null;
  createdAt: number;
}

interface Slot {
  entry: PendingGraph;
  expiresAt: number;
}

export type GraphTakeResult =
  | { entry: PendingGraph; expiresAt: number }
  | { dropped: 'expired' | 'arrival_mismatch' | 'none' };

export class PendingGraphStore {
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly capacity: number = GRAPH_LIMITS.pendingCap) {}

  put(entry: PendingGraph, ttlMs: number = GRAPH_LIMITS.pendingTtlMs): void {
    this.slots.delete(entry.conversationKey);
    this.slots.set(entry.conversationKey, { entry, expiresAt: entry.createdAt + ttlMs });
    while (this.slots.size > this.capacity) {
      const oldest = this.slots.keys().next().value;
      if (oldest === undefined) break;
      this.slots.delete(oldest);
    }
  }

  /**
   * Take the parked decision, or explain why it is not usable. A mismatch is not silently
   * ignored: the caller abandons the run with `end_reason='stale'` and counts `graph_stale`.
   */
  take(conversationKey: string, arrivalHash: string | null, now = Date.now()): GraphTakeResult {
    const slot = this.slots.get(conversationKey);
    if (!slot) return { dropped: 'none' };
    this.slots.delete(conversationKey);
    if (slot.expiresAt <= now) return { dropped: 'expired' };
    if (slot.entry.arrivalHash !== null && slot.entry.arrivalHash !== arrivalHash) {
      return { dropped: 'arrival_mismatch' };
    }
    return { entry: slot.entry, expiresAt: slot.expiresAt };
  }

  /** Put a consumed decision back: the request never reached the upstream. */
  restore(entry: PendingGraph, expiresAt: number = Date.now() + GRAPH_LIMITS.pendingTtlMs): boolean {
    if (this.slots.has(entry.conversationKey)) return false;
    this.slots.set(entry.conversationKey, { entry, expiresAt });
    return true;
  }

  sweep(now = Date.now()): number {
    let removed = 0;
    for (const [key, slot] of this.slots) {
      if (slot.expiresAt > now) continue;
      this.slots.delete(key);
      removed += 1;
    }
    return removed;
  }

  get size(): number {
    return this.slots.size;
  }

  clear(): void {
    this.slots.clear();
  }
}

let shared = new PendingGraphStore();

export function pendingGraphs(): PendingGraphStore {
  return shared;
}

export function resetPendingGraphsForTests(): PendingGraphStore {
  shared = new PendingGraphStore();
  return shared;
}
