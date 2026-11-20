import { AGENT_LIMITS } from '@/lib/agent/limits';
import { cadenceVerdict } from '@/lib/agent/reflection/cadence';
import type { ConversationState } from '@/lib/agent/reflection/state';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';

export type PreflightSkip = 'preflight_busy' | 'preflight_slow';

export type PreflightPlan =
  | { run: true; turn: number }
  /** `reason: null` is a silent "not applicable"; a code means "counted, then not waited for". */
  | { run: false; reason: PreflightSkip | null };

/**
 * Consecutive timer timeouts put preflight on a cool-down. An administrator who sets the limit
 * below the fast model's normal latency would otherwise make every `tool_result` request wait
 * for the whole limit; the guard bounds that to a handful of waits a minute. It never edits
 * a setting (invariant I2-INV-2): the administrator sees the timeouts and decides.
 */
export class PreflightGuard {
  private streak = 0;
  private coolingUntil = 0;

  constructor(private readonly clock: () => number = Date.now) {}

  isCooling(): boolean {
    return this.clock() < this.coolingUntil;
  }

  /** `timedOut` is the preflight timer firing; anything else (success, error) clears the streak. */
  record(timedOut: boolean): void {
    if (!timedOut) {
      this.streak = 0;
      return;
    }
    this.streak += 1;
    if (this.streak < AGENT_LIMITS.preflightSlowStreak) return;
    this.streak = 0;
    this.coolingUntil = this.clock() + AGENT_LIMITS.preflightSlowCooldownMs;
  }
}

const GUARD_CAP = 50;
let clockForGuards: (() => number) | undefined;
let guards = new Map<string, PreflightGuard>();
let inFlight = 0;

/**
 * One guard per fast model (its label): a slow fast-model override, or one tenant's timeouts,
 * must not cool preflight down for the models that answer in time, and a success elsewhere
 * must not reset the slow model's streak. Bounded: the least recently used label is dropped.
 */
export function preflightGuard(fastLabel = ''): PreflightGuard {
  const known = guards.get(fastLabel);
  const guard = known ?? new PreflightGuard(clockForGuards);
  guards.delete(fastLabel);
  guards.set(fastLabel, guard);
  if (guards.size > GUARD_CAP) guards.delete(guards.keys().next().value as string);
  return guard;
}

/** Process-wide count of preflight waits in progress (bounded by `preflightMaxInFlight`). */
export function preflightInFlight(): number {
  return inFlight;
}

export function enterPreflight(): void {
  inFlight += 1;
}

export function leavePreflight(): void {
  inFlight = Math.max(0, inFlight - 1);
}

export function resetPreflightForTests(clock?: () => number): void {
  clockForGuards = clock;
  guards = new Map();
  inFlight = 0;
}

export interface PreflightInput {
  plan: AgentPlan;
  conv: NeutralConversation;
  state: ConversationState;
  lastToolFailed: boolean;
}

/**
 * Pure decision: is this request one that should wait for a review (spec P2-5.2)? Everything
 * except the daily quota, which is a side effect and therefore the caller's step. An open
 * breaker already turned `features.reflection` off in the plan, so it is not read again here.
 */
export function planPreflight(input: PreflightInput): PreflightPlan {
  const { plan, conv, state } = input;
  const eligible =
    plan.reflection.mode === 'preflight' && plan.features.reflection && plan.fast !== null;
  if (!eligible || conv.tailKind !== 'tool_result') return { run: false, reason: null };
  const turn = conv.assistantTurns + 1;
  const verdict = cadenceVerdict({
    settings: plan.reflection,
    state,
    turn,
    lastToolFailed: input.lastToolFailed,
  });
  if (verdict !== 'cadence' && verdict !== 'failure_signal') return { run: false, reason: null };
  if (inFlight >= AGENT_LIMITS.preflightMaxInFlight) {
    return { run: false, reason: 'preflight_busy' };
  }
  if (preflightGuard(plan.fast?.label).isCooling()) return { run: false, reason: 'preflight_slow' };
  return { run: true, turn };
}
