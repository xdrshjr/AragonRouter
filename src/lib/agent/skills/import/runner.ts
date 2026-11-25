/**
 * The import runner (spec SK 5.9, P2-7): a small in-process queue, two at a time and one per
 * member, with a per-member cooldown after three consecutive failures.
 *
 * Every task is started through {@link runImportJob}, which catches its own error and turns it
 * into a `failed` row: a fire-and-forget promise that rejects would end the process on Node 22,
 * and this process is the whole gateway.
 */
import { fetchSource } from '@/lib/agent/skills/import/source';
import { compileDraft } from '@/lib/agent/skills/import/compile';
import {
  failJob,
  getImportJobAnyScope,
  setJobStatus,
  succeedJob,
} from '@/lib/agent/skills/import/jobs';
import { SKILL_LIMITS } from '@/lib/agent/limits';
import { SkillError } from '@/lib/agent/skills/errors';
import type { SkillImportErrorCode } from '@/lib/agent/skills/types';

interface QueueEntry {
  id: string;
  userId: string;
}

const MAX_CONCURRENCY = 2;

interface RunnerState {
  queue: QueueEntry[];
  running: Set<string>;
  perUser: Map<string, number>;
  failures: Map<string, number>;
  cooldownUntil: Map<string, number>;
}

const state: RunnerState = {
  queue: [],
  running: new Set(),
  perUser: new Map(),
  failures: new Map(),
  cooldownUntil: new Map(),
};

/** True while this member may start another import right now. */
export function isCoolingDown(userId: string, now: number = Date.now()): boolean {
  return (state.cooldownUntil.get(userId) ?? 0) > now;
}

function noteFailure(userId: string, now: number): void {
  const streak = (state.failures.get(userId) ?? 0) + 1;
  state.failures.set(userId, streak);
  if (streak >= SKILL_LIMITS.importFailStreak) {
    state.cooldownUntil.set(userId, now + SKILL_LIMITS.importCooldownMs);
    state.failures.set(userId, 0);
  }
}

function noteSuccess(userId: string): void {
  state.failures.delete(userId);
  state.cooldownUntil.delete(userId);
}

function errorCodeOf(error: unknown): SkillImportErrorCode {
  const details = (error as { details?: { code?: string } }).details;
  const code = details?.code;
  if (typeof code === 'string') return code as SkillImportErrorCode;
  if (error instanceof SkillError) {
    if (error.code === 'SKILL_URL_REJECTED') return 'url_rejected';
    if (error.code === 'SKILL_SECRET_DETECTED') return 'secret_detected';
    if (error.code === 'SKILL_TAG_REJECTED') return 'tag_rejected';
    if (error.code === 'SKILL_PAYLOAD_TOO_LARGE') return 'fetch_too_large';
  }
  return 'fetch_failed';
}

/** The whole job, with its own error handling: it never throws and never leaves a row running. */
export async function runImportJob(id: string): Promise<void> {
  const job = getImportJobAnyScope(id);
  if (!job) return;
  if (job.status !== 'queued') return;
  const userId = job.userId;
  try {
    setJobStatus(id, 'fetching');
    const source = await fetchSource(job.url);
    setJobStatus(id, 'compiling', {
      sourceChars: source.text.length,
      fetchedBytes: source.bytes,
      contentType: source.contentType,
    });
    const compiled = await compileDraft(source.text, { sourceUrl: job.url });
    succeedJob(
      id,
      {
        draft: compiled.draft,
        modelLabel: compiled.modelLabel,
        inputTokens: compiled.inputTokens,
        outputTokens: compiled.outputTokens,
        sourceChars: source.text.length,
        fetchedBytes: source.bytes,
        contentType: source.contentType,
      },
      userId,
    );
    noteSuccess(userId);
  } catch (error) {
    // Only a domain error's message is written for the member; anything else (a TypeError, a
    // SQLite error) is ours to read in the log, not theirs in the dialog (spec SK 5.9).
    const message =
      error instanceof SkillError
        ? error.message
        : 'the import failed unexpectedly; run it again';
    if (!(error instanceof SkillError)) console.error('[skills] import job failed:', error);
    failJob(id, userId, errorCodeOf(error), message);
    noteFailure(userId, Date.now());
  }
}

function pump(): void {
  const deferred: QueueEntry[] = [];
  while (state.running.size < MAX_CONCURRENCY && state.queue.length > 0) {
    const next = state.queue.shift() as QueueEntry;
    // One import per member at a time; the rest wait for this member's turn.
    if ((state.perUser.get(next.userId) ?? 0) > 0) {
      deferred.push(next);
      continue;
    }
    state.running.add(next.id);
    state.perUser.set(next.userId, (state.perUser.get(next.userId) ?? 0) + 1);
    void runImportJob(next.id).finally(() => {
      state.running.delete(next.id);
      state.perUser.set(next.userId, (state.perUser.get(next.userId) ?? 1) - 1);
      pump();
    });
  }
  if (deferred.length > 0) state.queue = [...deferred, ...state.queue];
}

/**
 * Queue one job. Returns immediately: the response goes out while the work happens, so a
 * member can close the page and still find the draft later.
 */
export function enqueue(id: string, userId: string): void {
  state.queue.push({ id, userId });
  pump();
}

export function queueDepth(): number {
  return state.queue.length;
}

export function resetRunnerForTests(): void {
  state.queue = [];
  state.running.clear();
  state.perUser.clear();
  state.failures.clear();
  state.cooldownUntil.clear();
}
