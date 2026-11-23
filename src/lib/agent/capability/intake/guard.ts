import { AGENT_LIMITS } from '@/lib/agent/limits';

/**
 * Consecutive wait timeouts put triage on a cool-down, so an administrator who sets `waitMs`
 * below the fast model's normal latency does not make every first request wait the whole time.
 * Same shape as `PreflightGuard`, with its own constants: reviews and triage never share a streak.
 */
export class IntakeGuard {
  private streak = 0;
  private coolingUntil = 0;

  constructor(private readonly clock: () => number = Date.now) {}

  isCooling(): boolean {
    return this.clock() < this.coolingUntil;
  }

  /** `timedOut` is the wait timer firing; a success or any other failure clears the streak. */
  record(timedOut: boolean): void {
    if (!timedOut) {
      this.streak = 0;
      return;
    }
    this.streak += 1;
    if (this.streak < AGENT_LIMITS.intakeSlowStreak) return;
    this.streak = 0;
    this.coolingUntil = this.clock() + AGENT_LIMITS.intakeCooldownMs;
  }
}

const GUARD_CAP = 50;
const MINUTE_MS = 60_000;
const KEY_CAP = 2000;

let clockForGuards: (() => number) | undefined;
let guards = new Map<string, IntakeGuard>();
let inFlight = 0;
let startsByKey = new Map<string, number[]>();

/** One guard per fast-model label, least recently used dropped (the shape of `preflightGuard`). */
export function intakeGuard(fastLabel = ''): IntakeGuard {
  const known = guards.get(fastLabel);
  const guard = known ?? new IntakeGuard(clockForGuards);
  guards.delete(fastLabel);
  guards.set(fastLabel, guard);
  if (guards.size > GUARD_CAP) guards.delete(guards.keys().next().value as string);
  return guard;
}

export function intakeInFlight(): number {
  return inFlight;
}

export function enterIntake(): void {
  inFlight += 1;
}

export function leaveIntake(): void {
  inFlight = Math.max(0, inFlight - 1);
}

function recentStarts(keyId: string, now: number): number[] {
  return (startsByKey.get(keyId) ?? []).filter((at) => now - at < MINUTE_MS);
}

/** Has this key started fewer than `intakeMaxPerKeyPerMinute` triages in the last minute? */
export function keyMayStartIntake(keyId: string, now: number = (clockForGuards ?? Date.now)()): boolean {
  return recentStarts(keyId, now).length < AGENT_LIMITS.intakeMaxPerKeyPerMinute;
}

/** Remember a started triage for the sliding per-key window (bounded, in memory). */
export function noteIntakeStart(keyId: string, now: number = (clockForGuards ?? Date.now)()): void {
  const starts = [...recentStarts(keyId, now), now];
  startsByKey.delete(keyId);
  startsByKey.set(keyId, starts);
  while (startsByKey.size > KEY_CAP) startsByKey.delete(startsByKey.keys().next().value as string);
}

export function resetIntakeGuardsForTests(clock?: () => number): void {
  clockForGuards = clock;
  guards = new Map();
  inFlight = 0;
  startsByKey = new Map();
}
