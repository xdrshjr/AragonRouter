import { execute, withTransaction } from '@/lib/db';
import { upsertCapabilityDaily } from '@/lib/agent/capability/stats';
import { upsertSkillDaily } from '@/lib/agent/skills/select';
import { insertSkillFetchEvent } from '@/lib/agent/skills/repository';
import { sumEffectDeltas, upsertEffect, type EffectDelta } from '@/lib/agent/effect/repository';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { insertRun, type AgentRunInput } from '@/lib/agent/runs';

export type BookkeepingItem =
  | {
      kind: 'served';
      userId: string;
      geneIds: readonly string[];
      memoryIds: readonly string[];
      /** Organization guidance is global (no owner), so its counter has no user scope. */
      guidanceIds?: readonly string[];
      /** Platform skills have no owner either (spec SK 5.3). */
      skillIds?: readonly string[];
      at: number;
    }
  | { kind: 'delivered'; userId: string; runId: string }
  | { kind: 'run'; run: AgentRunInput }
  | ({ kind: 'effect' } & EffectDelta)
  | {
      kind: 'capability';
      day: string;
      capability: string;
      source: string;
      hints: number;
      unmet: number;
    }
  | {
      kind: 'skill';
      day: string;
      skillId: string;
      source: string;
      hints: number;
      fetched: number;
      unmet: number;
    }
  | {
      /**
       * One L2 pull, buffered so a read endpoint does not pay a third synchronous write
       * (spec E §4.1.2). It inherits the buffer's `capacity` bound, so a flood of fetches can
       * never grow memory - or the table - without limit.
       */
      kind: 'skill_fetch';
      at: number;
      skillId: string;
      apiKeyId: string | null;
      etagHit: boolean;
    };

export interface BookkeepingOptions {
  capacity?: number;
  batch?: number;
  flushMs?: number;
  /** Writes one batch; defaults to a single SQLite transaction. */
  sink?: (items: readonly BookkeepingItem[]) => void;
}

/**
 * Mark a reflection advice as delivered (spec P3-8). Anonymous `?` placeholders only (`?1` reuse
 * fails on node:sqlite); `json_valid` keeps a damaged row from raising `malformed JSON`.
 */
const DELIVERED_SQL = `UPDATE agent_runs
     SET detail_json = json_set(detail_json, '$.delivered', json('true'))
   WHERE id = ? AND user_id = ? AND kind = 'reflection' AND status = 'advice'
     AND json_valid(detail_json)`;

function writeBatch(items: readonly BookkeepingItem[]): void {
  const effects: EffectDelta[] = [];
  withTransaction(() => {
    for (const item of items) {
      if (item.kind === 'run') {
        insertRun(item.run);
        continue;
      }
      if (item.kind === 'effect') {
        effects.push(item);
        continue;
      }
      if (item.kind === 'capability') {
        upsertCapabilityDaily(item);
        continue;
      }
      if (item.kind === 'skill') {
        upsertSkillDaily(item);
        continue;
      }
      if (item.kind === 'skill_fetch') {
        insertSkillFetchEvent(item);
        continue;
      }
      if (item.kind === 'delivered') {
        execute(DELIVERED_SQL, [item.runId, item.userId]);
        continue;
      }
      for (const id of item.geneIds) {
        execute(
          'UPDATE agent_genes SET served_count = served_count + 1, last_served_at = ? WHERE id = ? AND user_id = ?',
          [item.at, id, item.userId],
        );
      }
      for (const id of item.memoryIds) {
        execute(
          'UPDATE agent_memories SET served_count = served_count + 1, last_served_at = ? WHERE id = ? AND user_id = ?',
          [item.at, id, item.userId],
        );
      }
      for (const id of item.guidanceIds ?? []) {
        execute('UPDATE agent_org_guidance SET served_count = served_count + 1 WHERE id = ?', [id]);
      }
      for (const id of item.skillIds ?? []) {
        execute('UPDATE platform_skills SET served_count = served_count + 1 WHERE id = ?', [id]);
      }
    }
    for (const delta of sumEffectDeltas(effects)) upsertEffect(delta);
  });
}

/**
 * Hot-path bookkeeping (spec 5.11.1, RV-6): served counters and activity rows are buffered in
 * memory and written 2 s / 200 items at a time in one transaction. It is bounded (the oldest
 * item is dropped and counted when full) and independent of the model job queue, so a slow
 * reviewer can neither block nor starve it.
 */
export class BookkeepingBuffer {
  private items: BookkeepingItem[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dropped = 0;
  private readonly capacity: number;
  private readonly batch: number;
  private readonly flushMs: number;
  private readonly sink: (items: readonly BookkeepingItem[]) => void;

  constructor(options: BookkeepingOptions = {}) {
    this.capacity = options.capacity ?? AGENT_LIMITS.bookkeepingCap;
    this.batch = options.batch ?? AGENT_LIMITS.bookkeepingBatch;
    this.flushMs = options.flushMs ?? AGENT_LIMITS.bookkeepingFlushMs;
    this.sink = options.sink ?? writeBatch;
  }

  push(item: BookkeepingItem): void {
    if (this.items.length >= this.capacity) {
      this.items.shift();
      this.dropped += 1;
    }
    this.items.push(item);
    if (this.items.length >= this.batch) {
      this.flush();
      return;
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.flushMs);
    this.timer.unref?.();
  }

  /** Write everything now. A failing write is logged and its items are dropped, never retried. */
  flush(): number {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.items.length === 0) return 0;
    const batch = this.items;
    this.items = [];
    try {
      this.sink(batch);
    } catch (error) {
      console.error('[agent] bookkeeping flush failed:', error instanceof Error ? error.message : error);
      this.dropped += batch.length;
    }
    return batch.length;
  }

  get pending(): number {
    return this.items.length;
  }

  get droppedCount(): number {
    return this.dropped;
  }
}

let shared = new BookkeepingBuffer();

export function bookkeeping(): BookkeepingBuffer {
  return shared;
}

export function resetBookkeepingForTests(buffer: BookkeepingBuffer = new BookkeepingBuffer()): void {
  shared.flush();
  shared = buffer;
}
