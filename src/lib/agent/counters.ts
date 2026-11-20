import type { SkipReason } from '@/lib/agent/types';

const HOUR_MS = 3_600_000;
const RETAIN_HOURS = 24;

/**
 * In-process "why did nothing happen" counters (spec 5.12, RV-7): hour buckets x reason,
 * 24 hours retained, cleared on restart. The hot path pays one integer increment and never
 * touches the database.
 */
export class SkipCounters {
  private readonly buckets = new Map<number, Map<SkipReason, number>>();
  readonly since: number;

  constructor(private readonly clock: () => number = Date.now) {
    this.since = clock();
  }

  record(reason: SkipReason): void {
    const hour = Math.floor(this.clock() / HOUR_MS);
    let bucket = this.buckets.get(hour);
    if (!bucket) {
      bucket = new Map();
      this.buckets.set(hour, bucket);
      this.evict(hour);
    }
    bucket.set(reason, (bucket.get(reason) ?? 0) + 1);
  }

  private evict(currentHour: number): void {
    for (const hour of this.buckets.keys()) {
      if (hour <= currentHour - RETAIN_HOURS) this.buckets.delete(hour);
    }
  }

  /** Totals over the retained window, largest first. */
  snapshot(): { reason: SkipReason; count: number }[] {
    const hour = Math.floor(this.clock() / HOUR_MS);
    const totals = new Map<SkipReason, number>();
    for (const [bucketHour, bucket] of this.buckets) {
      if (bucketHour <= hour - RETAIN_HOURS) continue;
      for (const [reason, count] of bucket) totals.set(reason, (totals.get(reason) ?? 0) + count);
    }
    return [...totals.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count);
  }
}

let shared = new SkipCounters();

export function skipCounters(): SkipCounters {
  return shared;
}

export function resetSkipCountersForTests(): void {
  shared = new SkipCounters();
}
