import { describe, expect, it } from 'vitest';
import { decideReview } from '@/lib/agent/reflection/reviewer';
import type { ReflectionSettings } from '@/lib/agent/types';
import { assistant, call, conversation, outcome, user } from './helpers/conv';

const settings: ReflectionSettings = {
  mode: 'after',
  everyTurns: 3,
  contextTurns: 3,
  maxChars: 600,
  maxPerConversation: 8,
  when: 'agentic',
  focus: '',
  ttlSec: 600,
};
const fresh = { reviews: 0, lastReviewTurn: 0, inFlight: false };

/** A conversation that already holds `turns` assistant messages, so the next one is turns + 1. */
function after(turns: number) {
  const messages = [user('go')];
  for (let i = 0; i < turns; i += 1) messages.push(assistant(`s${i}`, [call(`c${i}`, 'bash')]));
  return conversation(messages);
}

describe('decideReview (AC-24)', () => {
  it('reviews on the cadence turn only', () => {
    const on = decideReview({
      settings,
      conv: after(2),
      outcome: outcome(),
      state: fresh,
      lastToolFailed: false,
    });
    expect(on).toMatchObject({ review: true, turn: 3, reason: 'cadence' });
    const off = decideReview({
      settings,
      conv: after(3),
      outcome: outcome(),
      state: fresh,
      lastToolFailed: false,
    });
    expect(off).toMatchObject({ review: false, reason: 'skip_cadence' });
  });

  it('only reviews a continuing session unless when=always', () => {
    const args = {
      conv: after(2),
      outcome: outcome({ toolCalls: [] }),
      state: fresh,
      lastToolFailed: false,
    };
    expect(decideReview({ settings, ...args }).reason).toBe('skip_not_agentic');
    expect(decideReview({ settings: { ...settings, when: 'always' }, ...args }).review).toBe(true);
  });

  it('lets a failure signal beat the cadence but keeps two turns between reviews', () => {
    const args = { settings, conv: after(3), outcome: outcome(), lastToolFailed: true };
    expect(decideReview({ ...args, state: fresh })).toMatchObject({
      review: true,
      reason: 'failure_signal',
    });
    expect(decideReview({ ...args, state: { ...fresh, lastReviewTurn: 3 } }).review).toBe(false);
    expect(decideReview({ ...args, state: { ...fresh, lastReviewTurn: 2 } }).review).toBe(true);
  });

  it('honours the per-conversation cap, single flight and incomplete responses', () => {
    const base = { settings, conv: after(2), outcome: outcome(), lastToolFailed: false };
    expect(decideReview({ ...base, state: { ...fresh, reviews: 8 } }).reason).toBe('skip_cap');
    expect(decideReview({ ...base, state: { ...fresh, inFlight: true } }).reason).toBe(
      'skip_in_flight',
    );
    for (const patch of [{ complete: false }, { aborted: true }, { status: 500 }]) {
      const verdict = decideReview({ ...base, outcome: outcome(patch), state: fresh });
      expect(verdict.reason).toBe('skip_incomplete');
    }
  });
});
