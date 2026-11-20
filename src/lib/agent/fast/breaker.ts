import type { FastFailure } from '@/lib/agent/types';

export type BreakerState = 'closed' | 'open' | 'half_open';

export interface BreakerSnapshot {
  state: BreakerState;
  failures: number;
  openedAt: number | null;
  retryAt: number | null;
  lastFailure: FastFailure | null;
}

export interface BreakerSettings {
  maxConsecutiveFailures: number;
  cooldownSec: number;
}

/** Failures that say the channel is unhealthy; model-quality problems do not count (D-24). */
const TRANSIENT: ReadonlySet<FastFailure> = new Set<FastFailure>([
  'timeout',
  'upstream_error',
  'no_credential',
  'egress_unavailable',
  'bad_response',
]);

export function isTransientFailure(reason: FastFailure): boolean {
  return TRANSIENT.has(reason);
}

/**
 * One global circuit breaker for the fast model: closed -> open after N consecutive transient
 * failures -> half-open after the cooldown (one probe is let through) -> closed on success.
 */
export class FastBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private probing = false;
  private lastFailure: FastFailure | null = null;
  private onOpen: ((snapshot: BreakerSnapshot) => void) | null = null;

  constructor(private readonly clock: () => number = Date.now) {}

  /** Called once per closed -> open transition (alert hook). */
  setOpenListener(listener: ((snapshot: BreakerSnapshot) => void) | null): void {
    this.onOpen = listener;
  }

  snapshot(settings: BreakerSettings): BreakerSnapshot {
    const state = this.stateOf(settings);
    return {
      state,
      failures: this.failures,
      openedAt: this.openedAt,
      retryAt: this.openedAt === null ? null : this.openedAt + settings.cooldownSec * 1000,
      lastFailure: this.lastFailure,
    };
  }

  private stateOf(settings: BreakerSettings): BreakerState {
    if (this.openedAt === null) return 'closed';
    return this.clock() - this.openedAt >= settings.cooldownSec * 1000 ? 'half_open' : 'open';
  }

  /** True while calls must be skipped (open, or half-open with a probe already in flight). */
  isOpen(settings: BreakerSettings): boolean {
    const state = this.stateOf(settings);
    if (state === 'closed') return false;
    if (state === 'open') return true;
    return this.probing;
  }

  /** Claim the single half-open probe slot; always true while closed. */
  tryAcquire(settings: BreakerSettings): boolean {
    const state = this.stateOf(settings);
    if (state === 'closed') return true;
    if (state === 'open' || this.probing) return false;
    this.probing = true;
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
    this.probing = false;
  }

  recordFailure(reason: FastFailure, settings: BreakerSettings): void {
    this.lastFailure = reason;
    if (!isTransientFailure(reason)) {
      this.probing = false;
      return;
    }
    const wasClosed = this.openedAt === null;
    this.failures += 1;
    const tripped = this.probing || this.failures >= settings.maxConsecutiveFailures;
    this.probing = false;
    if (!tripped) return;
    this.openedAt = this.clock();
    if (wasClosed) this.onOpen?.(this.snapshot(settings));
  }

  /** Administrator reset. */
  reset(): void {
    this.failures = 0;
    this.openedAt = null;
    this.probing = false;
  }
}

let shared = new FastBreaker();

export function fastBreaker(): FastBreaker {
  return shared;
}

export function resetFastBreakerForTests(breaker: FastBreaker = new FastBreaker()): FastBreaker {
  shared = breaker;
  return shared;
}
