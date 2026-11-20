import { describe, expect, it } from 'vitest';
import { prefixHash } from '@/lib/agent/digest/key';
import { PendingReviewStore, type PendingReview } from '@/lib/agent/reflection/pending';
import { runReview } from '@/lib/agent/reflection/run';
import { ConversationStateStore } from '@/lib/agent/reflection/state';
import { assistant, call, conversation, outcome, user } from './helpers/conv';

const history = [user('goal'), assistant('step', [call('a', 'bash')])];

function entry(patch: Partial<PendingReview> = {}): PendingReview {
  return {
    conversationKey: 'k1',
    prefixCount: history.length,
    prefixHash: prefixHash(history, history.length),
    text: 'fix the failing test',
    turn: 3,
    fastLabel: 'fast',
    runId: 'run_1',
    createdAt: 1000,
    ...patch,
  };
}

const next = conversation([...history, user('continue')]);

describe('PendingReviewStore (AC-21 / AC-22)', () => {
  it('delivers exactly once', () => {
    const store = new PendingReviewStore();
    store.put(entry());
    expect(store.take('k1', next, 2000)).toMatchObject({ entry: { text: 'fix the failing test' } });
    expect(store.take('k1', next, 2000)).toEqual({ dropped: 'none' });
  });

  it('drops an expired review and a different conversation key', () => {
    const store = new PendingReviewStore();
    store.put(entry(), 500);
    expect(store.take('k1', next, 1600)).toEqual({ dropped: 'expired' });
    store.put(entry());
    expect(store.take('other', next, 1600)).toEqual({ dropped: 'none' });
  });

  it('drops on a rewritten prefix and when the request has no new messages', () => {
    const store = new PendingReviewStore();
    store.put(entry());
    const compacted = conversation([user('summary'), assistant('x'), user('continue')]);
    expect(store.take('k1', compacted, 2000)).toEqual({ dropped: 'prefix_mismatch' });
    store.put(entry());
    expect(store.take('k1', conversation(history), 2000)).toEqual({ dropped: 'prefix_mismatch' });
  });

  it('keeps only the newest review per conversation and bounds the store', () => {
    const store = new PendingReviewStore(2);
    store.put(entry({ text: 'old' }));
    store.put(entry({ text: 'new' }));
    expect(store.size).toBe(1);
    store.put(entry({ conversationKey: 'k2' }));
    store.put(entry({ conversationKey: 'k3' }));
    expect(store.size).toBe(2);
    expect(store.take('k1', next, 2000)).toEqual({ dropped: 'none' });
  });

  it('restores a consumed review unless a newer one exists, and sweeps expired entries', () => {
    const store = new PendingReviewStore();
    store.put(entry());
    const taken = store.take('k1', next, 2000);
    if (!('entry' in taken)) throw new Error('expected entry');
    expect(store.restore(taken.entry, taken.expiresAt)).toBe(true);
    expect(store.restore(entry({ text: 'newer' }))).toBe(false);
    expect(store.sweep(taken.expiresAt + 1)).toBe(1);
    expect(store.size).toBe(0);
  });
});

describe('ConversationStateStore', () => {
  it('reads fresh state for unknown or expired keys and is LRU bounded', () => {
    const store = new ConversationStateStore(2, 1000);
    expect(store.get('a', 0)).toEqual({
      reviews: 0,
      lastReviewTurn: 0,
      lastLearnTurn: 0,
      inFlight: false,
    });
    store.update('a', { reviews: 2 }, 0);
    expect(store.get('a', 500).reviews).toBe(2);
    expect(store.get('a', 2000).reviews).toBe(0);
    store.update('b', { reviews: 1 }, 0);
    store.update('c', { reviews: 1 }, 0);
    expect(store.size).toBe(2);
  });
});

describe('runReview', () => {
  const settings = {
    mode: 'after' as const,
    everyTurns: 3,
    contextTurns: 3,
    maxChars: 600,
    maxPerConversation: 8,
    when: 'agentic' as const,
    focus: '',
    ttlSec: 600,
  };
  const fast = {
    target: { kind: 'route' as const, publicModelId: 'fast-pool' },
    label: 'fast-pool',
    protocol: 'anthropic' as const,
  };
  const job = {
    userId: 'u',
    keyId: 'k',
    modelKey: 'm',
    conversationKey: 'k1',
    conv: conversation(history),
    outcome: outcome(),
    turn: 2,
    fast,
    settings,
    timeoutMs: 1000,
  };

  it('parks advice with the prefix of the current history and sends a bounded digest', async () => {
    const store = new PendingReviewStore();
    let userText = '';
    const res = await runReview(job, {
      store,
      now: () => 5000,
      callFast: async (input) => {
        userText = input.user;
        return { ok: true, text: 'Fix the test first.', inputTokens: 10, outputTokens: 4, latencyMs: 3 };
      },
    });
    expect(res).toMatchObject({ status: 'advice', text: 'Fix the test first.', inputTokens: 10 });
    expect(userText.length).toBeLessThanOrEqual(4000);
    const taken = store.take('k1', next, 6000);
    expect(taken).toMatchObject({ entry: { turn: 2, fastLabel: 'fast-pool', prefixCount: 2 } });
  });

  it('stores nothing for OK or failures and maps timeout', async () => {
    const store = new PendingReviewStore();
    const ok = await runReview(job, {
      store,
      callFast: async () => ({
        ok: true,
        text: 'OK - on track.',
        inputTokens: null,
        outputTokens: null,
        latencyMs: 1,
      }),
    });
    expect(ok.status).toBe('ok');
    const slow = await runReview(job, {
      store,
      callFast: async () => ({ ok: false, reason: 'timeout', detail: 'x', latencyMs: 9 }),
    });
    expect(slow).toMatchObject({ status: 'timeout', reason: 'timeout' });
    const bad = await runReview(job, {
      store,
      callFast: async () => ({ ok: false, reason: 'upstream_error', detail: 'x', latencyMs: 9 }),
    });
    expect(bad).toMatchObject({ status: 'failed', reason: 'upstream_error' });
    expect(store.size).toBe(0);
  });
});
