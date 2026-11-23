import { bookkeeping } from '@/lib/agent/bookkeeping';
import { needStore, type NeedStore } from '@/lib/agent/capability/needs';
import type { TaskArrival } from '@/lib/agent/capability/intake/arrival';
import { parseIntakeReply } from '@/lib/agent/capability/intake/parse';
import { buildIntakeDigest, buildIntakeSystem } from '@/lib/agent/capability/intake/prompt';
import { capabilityStates } from '@/lib/agent/capability/state';
import { skipCounters } from '@/lib/agent/counters';
import { callFastModel } from '@/lib/agent/fast/call';
import type { FastCallInput, FastCallResult } from '@/lib/agent/fast/types';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import type { NeutralConversation, ResolvedFastTarget } from '@/lib/agent/types';
import { recordTokens } from '@/lib/agent/usage';
import type { CapabilityId } from '@/lib/media/types';

export interface IntakeJob {
  userId: string;
  keyId: string;
  modelKey: string;
  conversationKey: string;
  arrival: TaskArrival;
  /** The session's first request, given to the model only for a follow-up. */
  earlierGoal: string | null;
  catalogue: readonly CapabilityId[];
  fast: ResolvedFastTarget;
  /** The call's own ceiling (`lateMs`), not the caller's wait. */
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface IntakeVerdict {
  kind: 'need' | 'none' | 'unparsed' | 'failed' | 'timeout';
  needs: CapabilityId[];
  /** Sanitized; `null` when absent or rejected. */
  note: string | null;
  noteRejected: boolean;
  invalid: number;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface IntakeDeps {
  callFast?: (input: FastCallInput) => Promise<FastCallResult>;
}

function blank(kind: IntakeVerdict['kind'], latencyMs: number): IntakeVerdict {
  return {
    kind,
    needs: [],
    note: null,
    noteRejected: false,
    invalid: 0,
    latencyMs,
    inputTokens: null,
    outputTokens: null,
  };
}

/**
 * One triage: digest of the user's words -> fast model -> parsed verdict. It neither writes
 * `agent_runs` nor usage (`recordIntake` does) and never throws: any failure is a verdict.
 */
export async function runIntake(job: IntakeJob, deps: IntakeDeps = {}): Promise<IntakeVerdict> {
  const callFast = deps.callFast ?? callFastModel;
  try {
    const result = await callFast({
      resolved: job.fast,
      system: buildIntakeSystem(job.catalogue),
      user: buildIntakeDigest({ taskText: job.arrival.text, earlierGoal: job.earlierGoal }),
      maxTokens: AGENT_LIMITS.intakeOutputTokens,
      timeoutMs: job.timeoutMs,
      signal: job.signal,
    });
    if (!result.ok) return blank(result.reason === 'timeout' ? 'timeout' : 'failed', result.latencyMs);
    const parsed = parseIntakeReply(result.text, new Set(job.catalogue));
    return {
      ...parsed,
      latencyMs: result.latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    };
  } catch (error) {
    console.error('[agent] intake failed:', error instanceof Error ? error.message : error);
    return blank('failed', 0);
  }
}

/** Where the verdict ended up: the same request, a later one, or nowhere. */
export interface IntakeDelivery {
  /** The answer arrived after the request had been forwarded; it rides a later request. */
  late: boolean;
  /** The request body that carried it (known at write time only in the waiting mode). */
  injected?: boolean;
  /** Milliseconds the request waited; `null` for a background triage. */
  waitedMs: number | null;
  /** The verdict wanted a card but could not be parked (the task was replaced meanwhile). */
  staleNeed?: boolean;
  /** The client left while the call ran: tokens are booked, no activity row is written. */
  aborted?: boolean;
  /** The queue discarded the job before it ran (`queue_full` / `stale`): a `dropped` row, no tokens. */
  dropped?: string;
}

export interface IntakeSubject {
  userId: string;
  keyId: string;
  modelKey: string;
  conversationKey: string;
  fastLabel: string;
  turn: number;
}

type Outcome = 'hit' | 'none' | 'timeout' | 'late' | 'unparsed' | 'failed';

function outcomeOf(verdict: IntakeVerdict, delivery: IntakeDelivery): Outcome {
  if (verdict.kind !== 'need') return verdict.kind;
  if (delivery.late) return 'late';
  return delivery.staleNeed ? 'timeout' : 'hit';
}

/** `advice` is never used: that status belongs to the reviewer's delivered / feedback bookkeeping. */
function statusOf(verdict: IntakeVerdict): 'ok' | 'empty' | 'failed' | 'timeout' {
  if (verdict.kind === 'need') return 'ok';
  if (verdict.kind === 'failed') return 'failed';
  return verdict.kind === 'timeout' ? 'timeout' : 'empty';
}

/** Count what the verdict says about the protocol, so an administrator can see how it is followed. */
function countVerdict(verdict: IntakeVerdict): void {
  if (verdict.kind === 'unparsed') skipCounters().record('intake_unparsed');
  if (verdict.noteRejected) skipCounters().record('intake_note_rejected');
  if (verdict.invalid > 0) skipCounters().record('capability_need_invalid');
}

/**
 * Book one finished triage: tokens, counters and the activity row (`kind='reflection'`,
 * `detail.mode='intake'`; spec CA2 15.4.12). The row carries ids and lengths, never the sentence
 * or the model's reply, and its status is never `advice` (CA2-INV-12).
 */
export function recordIntake(
  subject: IntakeSubject,
  verdict: IntakeVerdict,
  delivery: IntakeDelivery,
): void {
  if (delivery.dropped) {
    pushRow(subject, { status: 'dropped', reason: delivery.dropped });
    return;
  }
  recordTokens(subject.userId, 'fast', verdict.inputTokens, verdict.outputTokens);
  if (delivery.aborted) return;
  countVerdict(verdict);
  const reason = verdict.kind === 'timeout' ? 'timeout' : null;
  pushRow(subject, { status: statusOf(verdict), reason, verdict, delivery });
}

interface RowParts {
  status: 'ok' | 'empty' | 'failed' | 'timeout' | 'dropped';
  reason: string | null;
  verdict?: IntakeVerdict;
  delivery?: IntakeDelivery;
}

function pushRow(subject: IntakeSubject, parts: RowParts): void {
  const { verdict, delivery } = parts;
  bookkeeping().push({
    kind: 'run',
    run: {
      userId: subject.userId,
      apiKeyId: subject.keyId,
      modelId: subject.modelKey,
      kind: 'reflection',
      status: parts.status,
      reason: parts.reason,
      fastLabel: subject.fastLabel,
      inputTokens: verdict?.inputTokens ?? null,
      outputTokens: verdict?.outputTokens ?? null,
      latencyMs: verdict?.latencyMs ?? null,
      conversationKey: subject.conversationKey,
      turn: subject.turn,
      detail: verdict && delivery ? detailOf(verdict, delivery) : { mode: 'intake' },
    },
  });
}

function detailOf(verdict: IntakeVerdict, delivery: IntakeDelivery): Record<string, unknown> {
  return {
    mode: 'intake',
    outcome: outcomeOf(verdict, delivery),
    waitedMs: delivery.waitedMs,
    ...(verdict.needs.length > 0 ? { needs: [...verdict.needs] } : {}),
    ...(verdict.note ? { noteChars: verdict.note.length } : {}),
    ...(verdict.noteRejected ? { noteRejected: true } : {}),
    ...(delivery.late ? { late: true } : {}),
    ...(delivery.injected === undefined ? {} : { injected: delivery.injected }),
  };
}

export interface ParkContext {
  conversationKey: string;
  conv: NeutralConversation;
  arrivalHash: string;
  ttlMs: number;
  /** `undefined`: the process-wide store (a test seam). */
  store?: NeedStore;
  now?: number;
}

/**
 * Park a verdict that missed its request for the conversation's next one (spec CA2 15.4.5). The
 * conversation may have moved on to a newer task meanwhile: then the answer is stale and is
 * dropped here, and counted, instead of reviving a task the user has replaced (CA2-INV-11).
 */
export function parkLate(verdict: IntakeVerdict, context: ParkContext): boolean {
  if (verdict.kind !== 'need' || verdict.needs.length === 0) return false;
  const now = context.now ?? Date.now();
  const latest = capabilityStates().get(context.conversationKey, now).arrival;
  if (latest?.hash !== context.arrivalHash) {
    skipCounters().record('intake_stale');
    return false;
  }
  (context.store ?? needStore()).put(
    {
      conversationKey: context.conversationKey,
      conv: context.conv,
      needs: verdict.needs,
      source: 'intake',
      now,
      note: verdict.note,
      arrivalHash: context.arrivalHash,
    },
    context.ttlMs,
  );
  skipCounters().record('intake_late');
  return true;
}
