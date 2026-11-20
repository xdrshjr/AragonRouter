import { describe, expect, it } from 'vitest';
import { buildReviewDigest } from '@/lib/agent/digest/digest';
import { buildFrames, lastSealedToolFailed } from '@/lib/agent/digest/frames';
import { conversationKey, prefixHash } from '@/lib/agent/digest/key';
import { assistant, call, conversation, outcome, result, user } from './helpers/conv';

describe('buildFrames', () => {
  it('attaches failure flags from the following results and marks the live frame pending', () => {
    const conv = conversation([
      user('fix it'),
      assistant('reading', [call('a', 'read_file', 'src/a.ts'), call('b', 'bash', 'npm test')]),
      user('', [result('a', false), result('b', true)]),
    ]);
    const frames = buildFrames(conv, outcome());
    expect(frames).toHaveLength(2);
    expect(frames[0]?.tools.map((t) => [t.name, t.isError, t.pending])).toEqual([
      ['read_file', false, false],
      ['bash', true, false],
    ]);
    expect(frames[1]?.tools[0]).toMatchObject({ name: 'bash', pending: true });
    expect(lastSealedToolFailed(frames)).toBe(true);
  });

  it('matches id-less results by position', () => {
    const conv = conversation([
      user('go'),
      assistant('x', [{ id: null, name: 'bash', arg: '' }]),
      user('', [{ id: null, isError: true, preview: '' }]),
    ]);
    expect(buildFrames(conv, null)[0]?.tools[0]?.isError).toBe(true);
  });
});

describe('buildReviewDigest (AC-25)', () => {
  it('is bounded whatever the conversation length and keeps the newest frames', () => {
    const messages = [user('start')];
    for (let i = 0; i < 1000; i += 1) {
      messages.push(assistant(`step ${i} ${'x'.repeat(5000)}`, [call(`c${i}`, 'bash', 'y'.repeat(900))]));
      messages.push(user('', [result(`c${i}`, i % 7 === 0)]));
    }
    messages.push(assistant('z'.repeat(1_000_000)));
    const conv = conversation(messages, 'g'.repeat(10_000));
    const text = buildReviewDigest(conv.goal, buildFrames(conv, outcome()), { contextTurns: 8 });
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.startsWith('Goal: ')).toBe(true);
    expect(text).toContain('Turn 1002:');
    expect(text).not.toContain('step 0 ');
  });

  it('drops the oldest frame first when the limit bites', () => {
    const frames = [1, 2, 3].map((index) => ({
      index,
      textTail: `t${index}`.padEnd(40, '.'),
      tools: [],
    }));
    const text = buildReviewDigest('goal', frames, { contextTurns: 3, maxChars: 90 });
    expect(text).toContain('Turn 3:');
    expect(text).not.toContain('Turn 1:');
  });

  it('never includes tool result previews', () => {
    const conv = conversation([
      user('go'),
      assistant('x', [call('a', 'bash', 'ls')]),
      user('', [{ id: 'a', isError: true, preview: 'SENTINEL-OUTPUT' }]),
    ]);
    const text = buildReviewDigest(conv.goal, buildFrames(conv, null), { contextTurns: 3 });
    expect(text).not.toContain('SENTINEL-OUTPUT');
    expect(text).toContain('bash(ls) FAILED');
  });
});

describe('conversationKey / prefixHash', () => {
  const base = [user('hello there'), assistant('hi', [call('a', 'bash')]), user('', [result('a', false)])];

  it('is stable, hex and 16 chars; null without a user message', () => {
    const key = conversationKey('key1', conversation(base), null);
    expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(conversationKey('key1', conversation([...base, assistant('more')]), null)).toBe(key);
    expect(conversationKey('key2', conversation(base), null)).not.toBe(key);
    expect(conversationKey('key1', conversation(base), 'proj-a')).not.toBe(key);
    expect(conversationKey('key1', conversation([assistant('x')]), null)).toBeNull();
  });

  it('keeps a prefix hash across a longer continuation and breaks on rewritten history', () => {
    const before = prefixHash(base, 3);
    const grown = [...base, assistant('a different later answer'), user('next')];
    expect(prefixHash(grown, 3)).toBe(before);
    const rewritten = [user('hello there (compacted)'), ...base.slice(1)];
    expect(prefixHash(rewritten, 3)).not.toBe(before);
  });

  it('ignores assistant text beyond 500 chars', () => {
    const a = [assistant('x'.repeat(500) + 'AAA')];
    const b = [assistant('x'.repeat(500) + 'BBB')];
    expect(prefixHash(a, 1)).toBe(prefixHash(b, 1));
  });
});
