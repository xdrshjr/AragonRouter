import type { ReflectionSettings } from '@/lib/agent/types';

/** Minimum number of turns between two failure-triggered reviews. */
export const FAILURE_REVIEW_GAP = 2;

export type CadenceVerdict =
  | 'cadence'
  | 'failure_signal'
  | 'skip_cap'
  | 'skip_in_flight'
  | 'skip_cadence';

export interface CadenceInput {
  settings: ReflectionSettings;
  state: { reviews: number; lastReviewTurn: number; inFlight: boolean };
  /** The turn this request or response belongs to (`assistantTurns + 1`). */
  turn: number;
  /** The previous turn's tool results contained a failure. */
  lastToolFailed: boolean;
}

/**
 * The part of "should this turn be reviewed?" that does not depend on a finished response:
 * the per-conversation budget, the single-flight rule, the cadence and the failure signal.
 * Both the after-the-fact review and the preflight review ask it, so they agree.
 */
export function cadenceVerdict(input: CadenceInput): CadenceVerdict {
  const { settings, state, turn } = input;
  if (state.reviews >= settings.maxPerConversation) return 'skip_cap';
  if (state.inFlight) return 'skip_in_flight';
  const onCadence = turn >= settings.everyTurns && turn % settings.everyTurns === 0;
  if (onCadence) return 'cadence';
  const failureDue = input.lastToolFailed && turn - state.lastReviewTurn >= FAILURE_REVIEW_GAP;
  return failureDue ? 'failure_signal' : 'skip_cadence';
}
