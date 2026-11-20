import { prefixHash } from '@/lib/agent/digest/key';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { NeutralConversation } from '@/lib/agent/types';

export interface PendingReview {
  conversationKey: string;
  prefixCount: number;
  prefixHash: string;
  text: string;
  turn: number;
  fastLabel: string;
  runId: string;
  createdAt: number;
  /** Used in the very request that produced it (preflight): never parked or restored. */
  ephemeral?: boolean;
}

export type TakeResult =
  | { entry: PendingReview; expiresAt: number }
  | { dropped: 'expired' | 'prefix_mismatch' | 'none' };

interface Slot {
  entry: PendingReview;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 600_000;

/**
 * Reviews waiting for the next request of their conversation (spec 5.6.5): LRU-bounded,
 * per-entry TTL, newest review per conversation wins, consumed on `take`.
 */
export class PendingReviewStore {
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly capacity: number = AGENT_LIMITS.pendingReviewCap) {}

  put(entry: PendingReview, ttlMs: number = DEFAULT_TTL_MS): void {
    this.slots.delete(entry.conversationKey);
    this.slots.set(entry.conversationKey, { entry, expiresAt: entry.createdAt + ttlMs });
    while (this.slots.size > this.capacity) {
      const oldest = this.slots.keys().next().value;
      if (oldest === undefined) break;
      this.slots.delete(oldest);
    }
  }

  /** Consume the review of `key` if it is unexpired and this request continues its history. */
  take(key: string, conv: NeutralConversation, now: number = Date.now()): TakeResult {
    const slot = this.slots.get(key);
    if (!slot) return { dropped: 'none' };
    this.slots.delete(key);
    if (slot.expiresAt <= now) return { dropped: 'expired' };
    const { entry } = slot;
    const continues =
      conv.messages.length > entry.prefixCount &&
      prefixHash(conv.messages, entry.prefixCount) === entry.prefixHash;
    return continues ? { entry, expiresAt: slot.expiresAt } : { dropped: 'prefix_mismatch' };
  }

  /**
   * Put a consumed review back after the request failed upstream (RV-18), unless a newer
   * review for the same conversation arrived meanwhile.
   */
  restore(entry: PendingReview, expiresAt: number = Date.now() + DEFAULT_TTL_MS): boolean {
    if (this.slots.has(entry.conversationKey)) return false;
    this.slots.set(entry.conversationKey, { entry, expiresAt });
    return true;
  }

  /** Drop expired entries; returns how many. */
  sweep(now: number = Date.now()): number {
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

let shared = new PendingReviewStore();

export function pendingReviews(): PendingReviewStore {
  return shared;
}

export function resetPendingReviewsForTests(): PendingReviewStore {
  shared = new PendingReviewStore();
  return shared;
}
