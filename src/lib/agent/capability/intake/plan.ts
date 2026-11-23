import type { AgentConfig } from '@/lib/agent/config';
import { intakeCatalogue } from '@/lib/agent/capability/duty';
import { classifyExecutor } from '@/lib/agent/capability/executors';
import { detectTaskArrival, type TaskArrival } from '@/lib/agent/capability/intake/arrival';
import {
  intakeGuard,
  intakeInFlight,
  keyMayStartIntake,
} from '@/lib/agent/capability/intake/guard';
import { intakeMemory } from '@/lib/agent/capability/intake/memory';
import type { IntakeVerdict } from '@/lib/agent/capability/intake/run';
import { skipCounters } from '@/lib/agent/counters';
import { fastBreaker } from '@/lib/agent/fast/breaker';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { reserveFastCall } from '@/lib/agent/pipeline-finish';
import { recordSkip } from '@/lib/agent/skips';
import { containsSecret } from '@/lib/agent/secrets';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import type { CapabilityId } from '@/lib/media/types';

export type IntakeSkip =
  | 'off'
  | 'no_arrival'
  | 'no_executor'
  | 'cap_reached'
  | 'no_catalogue'
  | 'secret'
  | 'cooling'
  | 'busy'
  | 'quota';

/**
 * Not asking again is not a refusal (spec CA2 15.4.4): a retry, a regeneration or a parallel
 * duplicate of a task that was already triaged has to receive the card too, so `reuse` and `join`
 * are `run: true` branches that spend nothing and call no model.
 */
export type IntakePlan =
  | { run: false; reason: IntakeSkip }
  | { run: true; mode: 'wait' | 'detached'; arrival: TaskArrival; catalogue: CapabilityId[] }
  | { run: true; mode: 'reuse'; arrival: TaskArrival; verdict: IntakeVerdict }
  | { run: true; mode: 'join'; arrival: TaskArrival; inflight: Promise<IntakeVerdict> };

export interface IntakeInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  convKey: string | null;
  config: AgentConfig;
  /** How many capabilities the lexicon already matched on this request. */
  lexiconHits: number;
  /** The arrival the caller already detected (avoids hashing the task text twice). */
  arrival?: TaskArrival | null;
  now?: number;
}

const skip = (reason: IntakeSkip): IntakePlan => ({ run: false, reason });

function isEnabled(input: IntakeInput): boolean {
  const { plan, config, convKey } = input;
  const { intake, sources } = config.capability;
  if (!plan.capability || !intake.enabled || !sources.intake || convKey === null) return false;
  return plan.fast !== null && !fastBreaker().isOpen(config.breaker);
}

function hasExecutor(conv: NeutralConversation): boolean {
  if (!conv.hasTools) return false;
  const executor = classifyExecutor(conv.toolNames);
  return executor === 'shell' || executor === 'script';
}

/** The answer a duplicate of an already-triaged task gets, or `null` for a task seen for the first time. */
function duplicateOf(convKey: string, arrival: TaskArrival, now: number): IntakePlan | null {
  const known = intakeMemory().lookup(convKey, arrival.hash, now);
  if (!known) return null;
  skipCounters().record('intake_dedup');
  if (known.verdict) return { run: true, mode: 'reuse', arrival, verdict: known.verdict };
  return known.inflight ? { run: true, mode: 'join', arrival, inflight: known.inflight } : null;
}

/** The gates that only read: a veto here costs nothing and changes nothing. */
function vetoOf(input: IntakeInput, arrival: TaskArrival, convKey: string): IntakeSkip | null {
  const { plan, config, now = Date.now() } = input;
  if (intakeMemory().asked(convKey, now) >= AGENT_LIMITS.intakeMaxPerConversation) return 'cap_reached';
  if (intakeCatalogue(plan, config).length === 0) return 'no_catalogue';
  if (containsSecret(arrival.text)) {
    skipCounters().record('intake_secret_skip');
    return 'secret';
  }
  if (intakeGuard(plan.fast?.label).isCooling()) {
    skipCounters().record('intake_cooling');
    return 'cooling';
  }
  if (intakeInFlight() >= AGENT_LIMITS.intakeMaxInFlight || !keyMayStartIntake(plan.keyId)) {
    skipCounters().record('intake_busy');
    return 'busy';
  }
  return null;
}

/**
 * Decide what happens to a new task (spec CA2 15.4.4): the gates run cheapest first and the one
 * with a side effect, the daily quota, runs last. A lexicon hit does not wait: the lexicon already
 * puts a card into this request, and the answer rides the next one.
 */
export function planIntake(input: IntakeInput): IntakePlan {
  const { plan, conv, convKey, config, now = Date.now() } = input;
  if (!isEnabled(input) || convKey === null) return skip('off');
  if (!hasExecutor(conv)) return skip('no_executor');
  const arrival = input.arrival === undefined ? detectTaskArrival(conv) : input.arrival;
  if (!arrival) return skip('no_arrival');
  const duplicate = duplicateOf(convKey, arrival, now);
  if (duplicate) return duplicate;
  const veto = vetoOf(input, arrival, convKey);
  if (veto) return skip(veto);
  if (!reserveFastCall(plan, config)) {
    recordSkip('quota_exhausted', plan);
    return skip('quota');
  }
  const mode = input.lexiconHits > 0 && config.capability.intake.detachOnLexiconHit ? 'detached' : 'wait';
  return { run: true, mode, arrival, catalogue: intakeCatalogue(plan, config) };
}
