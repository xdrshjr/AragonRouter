import { cadenceVerdict } from '@/lib/agent/reflection/cadence';
import type { NeutralConversation, ReflectionSettings, TurnOutcome } from '@/lib/agent/types';

export type ReviewReason =
  | 'cadence'
  | 'failure_signal'
  | 'skip_not_agentic'
  | 'skip_cadence'
  | 'skip_cap'
  | 'skip_in_flight'
  | 'skip_incomplete';

export interface ReviewDecisionInput {
  settings: ReflectionSettings;
  conv: NeutralConversation;
  outcome: TurnOutcome;
  state: { reviews: number; lastReviewTurn: number; inFlight: boolean };
  /** The previous turn's tool results contained a failure. */
  lastToolFailed: boolean;
}

export interface ReviewDecision {
  review: boolean;
  turn: number;
  reason: ReviewReason;
}

function isSuccessful(outcome: TurnOutcome): boolean {
  return outcome.complete && !outcome.aborted && outcome.status >= 200 && outcome.status < 300;
}

/**
 * Pure "should this finished response be reviewed?" (spec 5.6.1, conditions 1-5; the daily
 * quota is the caller's job). Every veto has a stable reason so tests and counters can name it.
 */
export function decideReview(input: ReviewDecisionInput): ReviewDecision {
  const { settings, conv, outcome, state } = input;
  const turn = conv.assistantTurns + 1;
  const veto = (reason: ReviewReason): ReviewDecision => ({ review: false, turn, reason });
  if (!isSuccessful(outcome)) return veto('skip_incomplete');
  const continues = outcome.toolCalls.length > 0 || settings.when === 'always';
  if (!continues) return veto('skip_not_agentic');
  const verdict = cadenceVerdict({ settings, state, turn, lastToolFailed: input.lastToolFailed });
  return verdict === 'cadence' || verdict === 'failure_signal'
    ? { review: true, turn, reason: verdict }
    : veto(verdict);
}
