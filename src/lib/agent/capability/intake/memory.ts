import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { IntakeVerdict } from '@/lib/agent/capability/intake/run';

const TASKS_PER_CONVERSATION = 8;

interface TaskRecord {
  /** The finished answer; `null` while the call is still running. */
  verdict: IntakeVerdict | null;
  /** The running call, shared by every duplicate request of the same task. */
  inflight: Promise<IntakeVerdict> | null;
}

interface Slot {
  asked: number;
  tasks: Map<string, TaskRecord>;
  touchedAt: number;
}

/**
 * Per-conversation memory of which tasks were already triaged (spec CA2-INV-7). A retry,
 * a regeneration or a parallel duplicate of the same task text reuses the answer instead of
 * paying for a second call; the count caps how many different tasks one conversation may triage.
 * LRU bounded with a TTL, in memory: losing it means at worst one repeated triage.
 */
export class IntakeMemory {
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly capacity: number = AGENT_LIMITS.conversationStateCap,
    private readonly ttlMs: number = AGENT_LIMITS.conversationStateTtlMs,
  ) {}

  private slot(key: string, now: number): Slot | null {
    const slot = this.slots.get(key);
    if (!slot) return null;
    if (now - slot.touchedAt <= this.ttlMs) return slot;
    this.slots.delete(key);
    return null;
  }

  /** How many triages this conversation has started. */
  asked(key: string, now: number = Date.now()): number {
    return this.slot(key, now)?.asked ?? 0;
  }

  lookup(key: string, hash: string, now: number = Date.now()): TaskRecord | null {
    return this.slot(key, now)?.tasks.get(hash) ?? null;
  }

  /** Record a triage that has just started; duplicates join `inflight` until `finish`. */
  begin(key: string, hash: string, inflight: Promise<IntakeVerdict>, now: number = Date.now()): void {
    const slot = this.slot(key, now) ?? { asked: 0, tasks: new Map(), touchedAt: now };
    slot.asked += 1;
    slot.touchedAt = now;
    slot.tasks.set(hash, { verdict: null, inflight });
    while (slot.tasks.size > TASKS_PER_CONVERSATION) {
      slot.tasks.delete(slot.tasks.keys().next().value as string);
    }
    this.slots.delete(key);
    this.slots.set(key, slot);
    while (this.slots.size > this.capacity) this.slots.delete(this.slots.keys().next().value as string);
  }

  /** Keep the finished answer (a failed one is kept too: a retry must not pay again). */
  finish(key: string, hash: string, verdict: IntakeVerdict): void {
    const record = this.slots.get(key)?.tasks.get(hash);
    if (record) {
      record.verdict = verdict;
      record.inflight = null;
    }
  }

  /** Forget a triage that never produced an answer (aborted or dropped), so a retry may ask again. */
  forget(key: string, hash: string): void {
    this.slots.get(key)?.tasks.delete(hash);
  }

  clear(): void {
    this.slots.clear();
  }
}

let shared = new IntakeMemory();

export function intakeMemory(): IntakeMemory {
  return shared;
}

export function resetIntakeMemoryForTests(): IntakeMemory {
  shared = new IntakeMemory();
  return shared;
}
