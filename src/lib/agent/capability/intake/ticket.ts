import type { AgentConfig } from '@/lib/agent/config';
import { detectIntent } from '@/lib/agent/capability/intent';
import { detectTaskArrival, type TaskArrival } from '@/lib/agent/capability/intake/arrival';
import {
  enterIntake,
  intakeGuard,
  leaveIntake,
  noteIntakeStart,
} from '@/lib/agent/capability/intake/guard';
import { intakeMemory } from '@/lib/agent/capability/intake/memory';
import { planIntake, type IntakePlan } from '@/lib/agent/capability/intake/plan';
import {
  parkLate,
  recordIntake,
  runIntake,
  type IntakeDeps,
  type IntakeJob,
  type IntakeSubject,
  type IntakeVerdict,
} from '@/lib/agent/capability/intake/run';
import type { NeedSource } from '@/lib/agent/capability/needs';
import { capabilityStates } from '@/lib/agent/capability/state';
import { skipCounters } from '@/lib/agent/counters';
import { refundFastCall } from '@/lib/agent/pipeline-finish';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { agentQueue } from '@/lib/agent/queue';
import type { PendingReview } from '@/lib/agent/reflection/pending';
import type { AgentTurn, PreflightTicket, TriageOutcome, TurnExtra } from '@/lib/agent/turn-types';
import type { AgentPlan, NeutralConversation, ResolvedFastTarget } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

export interface IntakeContext {
  plan: AgentPlan;
  conv: NeutralConversation;
  convKey: string | null;
  config: AgentConfig;
}

/** What the pipeline lends the ticket, so this file never imports `pipeline.ts` (no cycle). */
export interface IntakeTurnDeps {
  /** Compose the injection for this request with the triage result (`null` waited = not waited). */
  compose(review: PendingReview | null, waitedMs: number | null, extra: TurnExtra): AgentTurn;
  /** The "nothing happened" turn; it puts back whatever this request had already taken. */
  passthrough(): AgentTurn;
  /** Test seam for the model call. */
  model?: IntakeDeps;
  /** Millisecond clock for the waited time. */
  clock?: () => number;
}

/** What `planIntakeTicket` decided: wait on a ticket, inject now with `extra`, or nothing. */
export interface IntakeDecision {
  ticket?: PreflightTicket;
  extra?: TurnExtra;
}

const NOTHING: IntakeDecision = {};

/** What a duplicate sees when the triage it waited on was abandoned or discarded. */
const FAILED: IntakeVerdict = {
  kind: 'failed',
  needs: [],
  note: null,
  noteRejected: false,
  invalid: 0,
  latencyMs: 0,
  inputTokens: null,
  outputTokens: null,
};

/**
 * Every arrival of a task replaces the previous one (spec CA2-INV-11): the ledger of the old
 * task is cleared and the new arrival is written down, so a user who says "no images, please" is
 * never reminded of the images, and an answer that was triaged for the old task is told apart.
 * Nothing is written when both the triage and the follow-through are off (CA2-INV-1).
 */
export function noteTaskArrival(input: IntakeContext & { now?: number }): TaskArrival | null {
  const { plan, conv, convKey, config } = input;
  // Without tools nothing can call a capability, so there is no ledger to clear and no task to triage.
  if (!plan.capability || !convKey || !conv.hasTools || conv.tailKind !== 'user_text') return null;
  const { intake, sources } = config.capability;
  if (!(intake.enabled && sources.intake) && !intake.followThrough) return null;
  const arrival = detectTaskArrival(conv);
  if (!arrival) return null;
  const turn = conv.assistantTurns + 1;
  capabilityStates().update(convKey, { task: null, arrival: { hash: arrival.hash, turn } }, input.now);
  return arrival;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function defer<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A running triage: what it needs to be called, booked and parked, whichever mode it is in. */
interface Launch {
  context: IntakeContext & { convKey: string };
  arrival: TaskArrival;
  catalogue: CapabilityId[];
  fast: ResolvedFastTarget;
  done: Deferred<IntakeVerdict>;
}

function subjectOf(launch: Launch): IntakeSubject {
  const { plan, conv, convKey } = launch.context;
  return {
    userId: plan.userId,
    keyId: plan.keyId,
    modelKey: plan.modelKey,
    conversationKey: convKey,
    fastLabel: launch.fast.label,
    turn: conv.assistantTurns + 1,
  };
}

function lateMsOf(config: AgentConfig): number {
  return Math.min(config.fast.timeoutMs, AGENT_LIMITS.intakeLateMaxMs);
}

function jobOf(launch: Launch, signal: AbortSignal | undefined): IntakeJob {
  const { plan, conv, convKey, config } = launch.context;
  return {
    userId: plan.userId,
    keyId: plan.keyId,
    modelKey: plan.modelKey,
    conversationKey: convKey,
    arrival: launch.arrival,
    earlierGoal: launch.arrival.kind === 'followup' ? conv.goal : null,
    catalogue: launch.catalogue,
    fast: launch.fast,
    timeoutMs: lateMsOf(config),
    signal,
  };
}

/** Register the task in the per-conversation memory so a duplicate joins instead of paying again. */
function register(launch: Launch): void {
  const { plan, convKey } = launch.context;
  intakeMemory().begin(convKey, launch.arrival.hash, launch.done.promise);
  noteIntakeStart(plan.keyId);
}

function finish(launch: Launch, verdict: IntakeVerdict): void {
  intakeMemory().finish(launch.context.convKey, launch.arrival.hash, verdict);
  launch.done.resolve(verdict);
}

function parkContextOf(launch: Launch): Parameters<typeof parkLate>[1] {
  const { plan, conv, convKey } = launch.context;
  return {
    conversationKey: convKey,
    conv,
    arrivalHash: launch.arrival.hash,
    ttlMs: plan.reflection.ttlSec * 1000,
  };
}

/** The answer came after the request had left (or in the background): park it, then book it. */
function settleDeferred(launch: Launch, verdict: IntakeVerdict, waitedMs: number | null): void {
  const late = parkLate(verdict, parkContextOf(launch));
  recordIntake(subjectOf(launch), verdict, {
    late,
    injected: false,
    waitedMs,
    staleNeed: verdict.kind === 'need' && !late,
  });
}

type Waited = { verdict: IntakeVerdict } | { timedOut: true };

/** Race a promise against the wait timer; the timer is always cleared (no leaked handle). */
async function waitFor(promise: Promise<IntakeVerdict>, ms: number): Promise<Waited> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<Waited>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([promise.then((verdict) => ({ verdict }) as Waited), expired]);
  } finally {
    clearTimeout(timer);
  }
}

function extraOf(verdict: IntakeVerdict): TurnExtra {
  const needs = new Map<CapabilityId, NeedSource>(verdict.needs.map((id) => [id, 'intake']));
  const triage: TriageOutcome | null =
    verdict.kind === 'need' ? 'hit' : verdict.kind === 'none' ? 'none' : null;
  return { needs, note: verdict.note, triage };
}

function composeSafely(
  deps: IntakeTurnDeps,
  review: PendingReview | null,
  compose: { waitedMs: number | null; extra: TurnExtra },
): AgentTurn {
  try {
    return deps.compose(review, compose.waitedMs, compose.extra);
  } catch (error) {
    console.error('[agent] intake injection failed:', error instanceof Error ? error.message : error);
    return deps.passthrough();
  }
}

interface WaitRun {
  launch: Launch;
  review: PendingReview | null;
  deps: IntakeTurnDeps;
}

/** Start the fast call of a waiting triage; the answer is booked here exactly once. */
function startCall(run: WaitRun, signal: AbortSignal): Promise<IntakeVerdict> {
  const { launch, deps } = run;
  enterIntake();
  return runIntake(jobOf(launch, signal), deps.model)
    .then((verdict) => {
      finish(launch, verdict);
      return verdict;
    })
    .finally(leaveIntake);
}

/** The client left: the call may already be billed, so it is booked (tokens only) but never reused. */
function abandoned(run: WaitRun, call: Promise<IntakeVerdict> | null): AgentTurn {
  skipCounters().record('preflight_aborted');
  const { launch } = run;
  intakeMemory().forget(launch.context.convKey, launch.arrival.hash);
  if (call) {
    void call.then((verdict) => {
      recordIntake(subjectOf(launch), verdict, { late: false, waitedMs: null, aborted: true });
    });
  } else {
    // The call was never started, so the reserved quota goes back.
    refundFastCall(launch.context.plan, launch.context.config);
    launch.done.resolve({ ...FAILED });
  }
  return run.deps.passthrough();
}

async function runWaiting(run: WaitRun, signal: AbortSignal | undefined): Promise<AgentTurn> {
  const { launch, review, deps } = run;
  if (signal?.aborted) return abandoned(run, null);
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const controller = new AbortController();
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  const call = startCall(run, controller.signal);
  const waited = await waitFor(call, launch.context.config.capability.intake.waitMs);
  const waitedMs = Math.max(0, clock() - startedAt);
  if (signal?.aborted) return abandoned(run, call);
  if ('verdict' in waited) return settleOnTime(run, waited.verdict, waitedMs);
  intakeGuard(launch.fast.label).record(true);
  skipCounters().record('intake_timeout');
  void call.then((verdict) => settleDeferred(launch, verdict, waitedMs));
  return composeSafely(deps, review, { waitedMs, extra: { triage: 'timeout' } });
}

function settleOnTime(run: WaitRun, verdict: IntakeVerdict, waitedMs: number): AgentTurn {
  const { launch, review, deps } = run;
  intakeGuard(launch.fast.label).record(false);
  const extra = extraOf(verdict);
  recordIntake(subjectOf(launch), verdict, {
    late: false,
    injected: verdict.kind === 'need',
    waitedMs,
  });
  return composeSafely(deps, review, { waitedMs, extra });
}

/** A duplicate of a triage that is still running waits for that one answer, under its own timer. */
async function runJoining(
  run: WaitRun,
  inflight: Promise<IntakeVerdict>,
  signal: AbortSignal | undefined,
): Promise<AgentTurn> {
  const { review, deps, launch } = run;
  if (signal?.aborted) return deps.passthrough();
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const waited = await waitFor(inflight, launch.context.config.capability.intake.waitMs);
  const waitedMs = Math.max(0, clock() - startedAt);
  if (signal?.aborted) return deps.passthrough();
  const extra = 'verdict' in waited ? extraOf(waited.verdict) : { triage: 'timeout' as const };
  return composeSafely(deps, review, { waitedMs, extra });
}

function launchOf(
  context: IntakeContext,
  planned: { arrival: TaskArrival; catalogue: CapabilityId[] },
): Launch | null {
  const { convKey, plan } = context;
  if (convKey === null || plan.fast === null) return null;
  return {
    context: { ...context, convKey },
    arrival: planned.arrival,
    catalogue: planned.catalogue,
    fast: plan.fast,
    done: defer<IntakeVerdict>(),
  };
}

/** The background mode: the request goes out with the lexicon card; the answer rides the next one. */
function startDetached(launch: Launch, deps: IntakeTurnDeps): void {
  const { plan, config, convKey } = launch.context;
  const giveBack = (): void => {
    refundFastCall(plan, config);
    intakeMemory().forget(convKey, launch.arrival.hash);
    launch.done.resolve({ ...FAILED });
  };
  register(launch);
  const queued = agentQueue().enqueue({
    kind: 'intake',
    userId: plan.userId,
    onDrop: (reason) => {
      giveBack();
      recordIntake(subjectOf(launch), { ...FAILED }, { late: false, waitedMs: null, dropped: reason });
    },
    run: async () => {
      enterIntake();
      try {
        const verdict = await runIntake(jobOf(launch, undefined), deps.model);
        finish(launch, verdict);
        settleDeferred(launch, verdict, null);
      } finally {
        leaveIntake();
      }
    },
  });
  if (!queued) giveBack();
}

function decisionOf(
  planned: Exclude<IntakePlan, { run: false }>,
  context: IntakeContext,
  parts: { review: PendingReview | null; deps: IntakeTurnDeps },
): IntakeDecision {
  const { review, deps } = parts;
  if (planned.mode === 'reuse') return { extra: extraOf(planned.verdict) };
  const catalogue = planned.mode === 'join' ? [] : planned.catalogue;
  const launch = launchOf(context, { arrival: planned.arrival, catalogue });
  if (!launch) return NOTHING;
  const run: WaitRun = { launch, review, deps };
  if (planned.mode === 'join') {
    return { ticket: { run: (signal) => runJoining(run, planned.inflight, signal) } };
  }
  if (planned.mode === 'detached') {
    startDetached(launch, deps);
    return { extra: { triage: 'detached' } };
  }
  register(launch);
  return { ticket: { run: (signal) => runWaiting(run, signal) } };
}

/**
 * The triage of a new task (spec CA2 15.4.5): decide, reserve, and either return a ticket the
 * relay awaits (the lexicon is blind, so the request waits up to `waitMs`), or extra needs to
 * inject right away (the answer is already known), or start the background mode. Never throws.
 */
export function planIntakeTicket(
  context: IntakeContext & { arrival: TaskArrival | null },
  parts: { review: PendingReview | null; deps: IntakeTurnDeps },
): IntakeDecision {
  const { conv, config } = context;
  try {
    const lexiconHits = config.capability.sources.lexicon ? detectIntent(conv).length : 0;
    const planned = planIntake({ ...context, lexiconHits });
    if (!planned.run) return NOTHING;
    return decisionOf(planned, context, parts);
  } catch (error) {
    console.error('[agent] intake planning failed:', error instanceof Error ? error.message : error);
    skipCounters().record('plan_error');
    return NOTHING;
  }
}
