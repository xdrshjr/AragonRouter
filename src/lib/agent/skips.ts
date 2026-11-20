import { bookkeeping } from '@/lib/agent/bookkeeping';
import { skipCounters } from '@/lib/agent/counters';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { PERSISTED_SKIP_REASONS, type SkipReason } from '@/lib/agent/types';

const lastRowAt = new Map<string, number>();

export interface SkipSubject {
  userId: string;
  keyId: string;
  modelKey: string;
}

/**
 * Count a veto (always, in memory) and, for the few "should have worked" reasons only, write
 * an activity row at most once per user and reason every 10 minutes (spec 5.12, RV-7). The
 * everyday "this model was not named" never reaches the database.
 */
export function recordSkip(reason: SkipReason, subject: SkipSubject | null): void {
  skipCounters().record(reason);
  if (!subject || !PERSISTED_SKIP_REASONS.includes(reason)) return;
  const key = `${subject.userId}|${reason}`;
  const now = Date.now();
  if (now - (lastRowAt.get(key) ?? 0) < AGENT_LIMITS.skipRunWindowMs) return;
  lastRowAt.set(key, now);
  if (lastRowAt.size > 5000) lastRowAt.clear();
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: subject.userId,
      apiKeyId: subject.keyId,
      modelId: subject.modelKey,
      kind: 'inject',
      status: 'skipped',
      reason,
    },
  });
}

export function resetSkipRowsForTests(): void {
  lastRowAt.clear();
}
