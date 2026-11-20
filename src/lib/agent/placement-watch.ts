import { AGENT_LIMITS } from '@/lib/agent/limits';
import { recordSkip, type SkipSubject } from '@/lib/agent/skips';

/** Window slots are five minutes wide: a model holds at most twelve of them. */
const SLOT_MS = 5 * 60_000;
const SUSPECT_MIN_REJECTED = 5;
const SUSPECT_MIN_SHARE = 0.2;

interface Slot {
  accepted: number;
  rejected: number;
}

export interface PlacementWatchRow {
  modelId: string;
  accepted: number;
  rejected: number;
  suspect: boolean;
}

/**
 * Passive evidence about injection shape (spec 6.3, R-19): of the requests that really carried
 * an envelope, how many did the upstream refuse with 400/422 in the last hour. In memory,
 * bounded to 200 models (least recently seen goes first) and cleared on restart. It only
 * observes: it never changes a setting and never causes a request to be resent.
 */
export class PlacementWatch {
  private readonly models = new Map<string, Map<number, Slot>>();

  constructor(private readonly clock: () => number = Date.now) {}

  recordRejected(modelKey: string): void {
    this.slotFor(modelKey).rejected += 1;
  }

  recordAccepted(modelKey: string): void {
    this.slotFor(modelKey).accepted += 1;
  }

  suspect(modelKey: string): boolean {
    return this.totals(modelKey.toLowerCase()).suspect;
  }

  snapshot(): PlacementWatchRow[] {
    const rows = [...this.models.keys()].map((modelId) => ({ modelId, ...this.totals(modelId) }));
    return rows
      .filter((row) => row.accepted + row.rejected > 0)
      .sort((a, b) => Number(b.suspect) - Number(a.suspect) || b.rejected - a.rejected);
  }

  private slotFor(modelKey: string): Slot {
    const key = modelKey.toLowerCase();
    const slots = this.models.get(key) ?? new Map<number, Slot>();
    this.models.delete(key);
    this.models.set(key, slots);
    if (this.models.size > AGENT_LIMITS.placementWatchCap) {
      this.models.delete(this.models.keys().next().value as string);
    }
    const start = Math.floor(this.clock() / SLOT_MS) * SLOT_MS;
    this.prune(slots);
    const slot = slots.get(start) ?? { accepted: 0, rejected: 0 };
    slots.set(start, slot);
    return slot;
  }

  private prune(slots: Map<number, Slot>): void {
    const oldest = this.clock() - AGENT_LIMITS.placementWatchWindowMs;
    for (const start of slots.keys()) if (start + SLOT_MS <= oldest) slots.delete(start);
  }

  private totals(key: string): { accepted: number; rejected: number; suspect: boolean } {
    const slots = this.models.get(key);
    if (!slots) return { accepted: 0, rejected: 0, suspect: false };
    this.prune(slots);
    let accepted = 0;
    let rejected = 0;
    for (const slot of slots.values()) {
      accepted += slot.accepted;
      rejected += slot.rejected;
    }
    const share = rejected / Math.max(1, rejected + accepted);
    const suspect = rejected >= SUSPECT_MIN_REJECTED && share >= SUSPECT_MIN_SHARE;
    return { accepted, rejected, suspect };
  }
}

let shared = new PlacementWatch();

export function placementWatch(): PlacementWatch {
  return shared;
}

export function resetPlacementWatchForTests(
  replacement: PlacementWatch = new PlacementWatch(),
): void {
  shared = replacement;
}

/**
 * Called once per finished upstream answer. Only a request that really carried an envelope
 * counts, and only 400/422 count against it: 401/403/404/408/413/415 are credentials, a missing
 * model or the client's own doing. Watching is a side channel: it must never throw into the
 * response path.
 */
export function observeInjection(
  subject: SkipSubject,
  injected: boolean,
  status: number,
): void {
  if (!injected) return;
  try {
    if (status === 400 || status === 422) {
      placementWatch().recordRejected(subject.modelKey);
      recordSkip('inject_rejected', subject);
    } else if (status >= 200 && status < 300) {
      placementWatch().recordAccepted(subject.modelKey);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : error;
    console.error('[agent] placement watch failed:', message);
  }
}
