import { evaluateAlerts } from '@/lib/alerts/evaluator';
import { getCredentialPatrolMode, getPoolAlertsMode } from '@/lib/env';
import { redactSecrets } from '@/lib/upstream';
import { runPatrolTick } from './patrol';

export const PATROL_HEARTBEAT_MS = 60_000;
const SCHEDULER_KEY = Symbol.for('aragon.credentialPatrol');

interface SchedulerState {
  timer: ReturnType<typeof setInterval> | null;
  /** A tick is in flight: the next heartbeat must not start a second one. */
  running: boolean;
}

export interface SchedulerOptions {
  heartbeatMs?: number;
  /** Replaces the real round (tests). */
  tick?: () => Promise<unknown>;
  /** Replaces the alert pass (tests). It is started after the round and never awaited. */
  alerts?: () => Promise<unknown>;
}

/** One state per process, on `globalThis`: hot reloads and duplicated bundles share it. */
function schedulerState(): SchedulerState {
  const holder = globalThis as unknown as Record<symbol, SchedulerState | undefined>;
  let state = holder[SCHEDULER_KEY];
  if (!state) {
    state = { timer: null, running: false };
    holder[SCHEDULER_KEY] = state;
  }
  return state;
}

export function isPatrolSchedulerRunning(): boolean {
  return schedulerState().timer !== null;
}

/** Stop the heartbeat (tests, shutdown). Safe to call when nothing runs. */
export function stopPatrolScheduler(): void {
  const state = schedulerState();
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  state.running = false;
}

/**
 * Start the heartbeat that drives {@link runPatrolTick}. Starting twice leaves exactly
 * one timer: the previous handle is cleared first (a dev-server reload re-runs `register`).
 * The timer is `unref`'d so it never keeps a process alive, and a failing round is logged
 * and survived - the next heartbeat tries again.
 */
export function startPatrolScheduler(options: SchedulerOptions = {}): void {
  stopPatrolScheduler();
  const state = schedulerState();
  const tick = options.tick ?? defaultTick;
  const alerts = options.alerts ?? (() => evaluateAlerts());
  const beat = async (): Promise<void> => {
    if (state.running) return;
    state.running = true;
    try {
      await tick();
    } catch (error) {
      console.error('[patrol] round failed:', redactSecrets(String(error), []));
    } finally {
      state.running = false;
    }
    // Not awaited and outside the `running` guard: a slow webhook receiver must never
    // hold up the next patrol round. The alert pass has its own in-flight guard.
    void alerts().catch((error) => {
      console.error('[alerts] pass failed:', redactSecrets(String(error), []));
    });
  };
  state.timer = setInterval(() => void beat(), options.heartbeatMs ?? PATROL_HEARTBEAT_MS);
  state.timer.unref?.();
}

/** The patrol round, or nothing when `CREDENTIAL_PATROL=off` (the alerts may still run). */
function defaultTick(): Promise<unknown> {
  return getCredentialPatrolMode() === 'on' ? runPatrolTick() : Promise.resolve();
}

/**
 * Whether this process should run the heartbeat at all: a Node server, not a build, and
 * at least one of the patrol and the pool alerts switched on (both are, by default).
 */
export function shouldStartPatrol(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NEXT_RUNTIME !== 'nodejs') return false;
  if (env.NEXT_PHASE === 'phase-production-build') return false;
  return getCredentialPatrolMode() === 'on' || getPoolAlertsMode() === 'on';
}

/** Entry point for `instrumentation.ts`. */
export function startPatrolFromEnvironment(): boolean {
  if (!shouldStartPatrol()) return false;
  startPatrolScheduler();
  return true;
}
