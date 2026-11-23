import { prefixHash } from '@/lib/agent/digest/key';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { NeutralConversation } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

/** Where a need came from; the lexicon is handled synchronously and never parked. */
export type NeedSource = 'reflection' | 'gap' | 'intake';

export interface NeedEntry {
  conversationKey: string;
  prefixCount: number;
  prefixHash: string;
  /** First writer wins per capability: the source of the earliest report is kept. */
  needs: Map<CapabilityId, NeedSource>;
  /** The triage sentence that goes with the needs (already sanitized); the first writer's wins. */
  note: string | null;
  /** The task arrival that produced them; a newer arrival makes the entry stale (CA2-INV-11). */
  arrivalHash: string | null;
  createdAt: number;
}

export type NeedTake =
  | { entry: NeedEntry; expiresAt: number }
  | { dropped: 'expired' | 'prefix_mismatch' | 'none' };

interface Slot {
  entry: NeedEntry;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 600_000;

export interface NeedInput {
  conversationKey: string;
  conv: NeutralConversation;
  needs: readonly CapabilityId[];
  source: NeedSource;
  now: number;
  note?: string | null;
  arrivalHash?: string | null;
}

/**
 * Capabilities a conversation was found to need, waiting for its next request (spec CA 5.10).
 *
 * It copies the pending-review store's behaviour (LRU bound, TTL, "this request continues that
 * history" check, consume on take, restore after an upstream refusal) but is separate on
 * purpose: reviews are only taken when the reflection feature is on, so a need parked there
 * would never reach a control-arm conversation, a model without a fast model, or a preflight
 * request (spec CA RV-2).
 */
export class NeedStore {
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly capacity: number = AGENT_LIMITS.pendingReviewCap) {}

  /** Park `needs` for the conversation, merging with what is already waiting. */
  put(input: NeedInput, ttlMs: number = DEFAULT_TTL_MS): void {
    const { conversationKey, conv, now } = input;
    const existing = this.slots.get(conversationKey);
    const needs = new Map(existing?.entry.needs ?? []);
    for (const id of input.needs) if (!needs.has(id)) needs.set(id, input.source);
    const prefixCount = conv.messages.length;
    const entry: NeedEntry = {
      conversationKey,
      prefixCount,
      prefixHash: prefixHash(conv.messages, prefixCount),
      needs,
      note: existing?.entry.note ?? input.note ?? null,
      arrivalHash: input.arrivalHash ?? existing?.entry.arrivalHash ?? null,
      createdAt: now,
    };
    this.slots.delete(conversationKey);
    this.slots.set(conversationKey, { entry, expiresAt: now + ttlMs });
    while (this.slots.size > this.capacity) {
      const oldest = this.slots.keys().next().value;
      if (oldest === undefined) break;
      this.slots.delete(oldest);
    }
  }

  /** Consume the needs of `key` if they are unexpired and this request continues their history. */
  take(key: string, conv: NeutralConversation, now: number = Date.now()): NeedTake {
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

  /** Put consumed needs back after the request failed upstream, unless newer ones arrived. */
  restore(entry: NeedEntry, expiresAt: number = Date.now() + DEFAULT_TTL_MS): boolean {
    if (this.slots.has(entry.conversationKey)) return false;
    this.slots.set(entry.conversationKey, { entry, expiresAt });
    return true;
  }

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

let shared = new NeedStore();

export function needStore(): NeedStore {
  return shared;
}

export function resetNeedStoreForTests(): NeedStore {
  shared = new NeedStore();
  return shared;
}
