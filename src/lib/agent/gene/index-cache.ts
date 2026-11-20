import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { IndexedDoc } from '@/lib/agent/gene/rank';
import type { Gene, MemoryNote } from '@/lib/agent/types';

interface Entry<T> {
  rev: number;
  at: number;
  rows: T[];
}

/**
 * Per-user retrieval index cache (spec 5.8.3): rows stay resident, any write bumps the
 * user's revision (same-process invalidation: the gateway is single process by design) and
 * a 60 s TTL is the backstop. Kept to 200 users, oldest evicted first.
 */
export class UserIndexCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly revisions = new Map<string, number>();

  constructor(
    private readonly ttlMs: number = AGENT_LIMITS.indexCacheTtlMs,
    private readonly maxUsers: number = AGENT_LIMITS.indexUserCap,
  ) {}

  /** Invalidate one user's index after any write to their rows. */
  bump(userId: string): void {
    this.revisions.set(userId, (this.revisions.get(userId) ?? 0) + 1);
    this.entries.delete(userId);
  }

  get(userId: string, load: () => T[], now: number = Date.now()): T[] {
    const rev = this.revisions.get(userId) ?? 0;
    const hit = this.entries.get(userId);
    if (hit && hit.rev === rev && now - hit.at < this.ttlMs) return hit.rows;
    const rows = load();
    this.entries.delete(userId);
    this.entries.set(userId, { rev, at: now, rows });
    while (this.entries.size > this.maxUsers) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return rows;
  }

  clear(): void {
    this.entries.clear();
    this.revisions.clear();
  }
}

export const geneIndex = new UserIndexCache<IndexedDoc<Gene>>();
export const memoryIndex = new UserIndexCache<IndexedDoc<MemoryNote>>();

export function resetIndexCachesForTests(): void {
  geneIndex.clear();
  memoryIndex.clear();
}
