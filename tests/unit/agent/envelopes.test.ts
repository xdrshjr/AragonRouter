import { beforeEach, describe, expect, it } from 'vitest';
import { stripClientEnvelopes } from '@/lib/agent/digest/envelopes';
import { parseConversation } from '@/lib/agent/digest/messages';
import {
  UnknownTagCounter,
  listUnknownTags,
  resetUnknownTagsForTests,
} from '@/lib/agent/digest/unknown-tags';
import { CLIENT_ENVELOPE_TAGS, CLIENT_UNWRAP_TAGS } from '@/lib/agent/limits';
import { ENVELOPE_GOLDEN } from './fixtures/envelopes.golden';

function lastUserText(content: string): string | undefined {
  const body = { messages: [{ role: 'user', content }] };
  return parseConversation('anthropic', body)?.lastUserText;
}

beforeEach(() => resetUnknownTagsForTests(new UnknownTagCounter()));

describe('stripClientEnvelopes golden samples (AC-70)', () => {
  for (const sample of ENVELOPE_GOLDEN) {
    it(sample.name, () => {
      expect(stripClientEnvelopes(sample.input)).toBe(sample.expected);
    });
  }

  it('keeps the two tables disjoint', () => {
    const overlap = CLIENT_UNWRAP_TAGS.filter((tag) => CLIENT_ENVELOPE_TAGS.includes(tag));
    expect(overlap).toEqual([]);
  });

  it('feeds retrieval and #remember the typed text, not an empty message', () => {
    expect(lastUserText('<user_query>fix the bug</user_query>')).toBe('fix the bug');
    expect(lastUserText('<environment_context>x</environment_context>fix it')).toBe('fix it');
  });
});

describe('stripClientEnvelopes is bounded', () => {
  const limitMs = 50;

  /** Best of three: a backtracking blow-up stays slow every time, a loaded CI box does not. */
  function elapsed(input: string): number {
    const runs = [0, 1, 2].map(() => {
      const started = performance.now();
      stripClientEnvelopes(input);
      return performance.now() - started;
    });
    return Math.min(...runs);
  }

  it('survives 100 KB of angle brackets', () => {
    expect(elapsed('<'.repeat(100_000))).toBeLessThan(limitMs);
    expect(elapsed('<<<>'.repeat(25_000))).toBeLessThan(limitMs);
  });

  it('survives 100 KB of unclosed envelope and wrapper tags', () => {
    expect(elapsed('<system-reminder>'.repeat(6000))).toBeLessThan(limitMs);
    expect(elapsed('<system-reminder a '.repeat(5000))).toBeLessThan(limitMs);
    expect(elapsed('<task '.repeat(16_000))).toBeLessThan(limitMs);
    expect(elapsed('<git_status></git_status'.repeat(4000))).toBeLessThan(limitMs);
  });

  it('still removes many closed blocks in one pass', () => {
    const input = '<open_files>a</open_files>x'.repeat(4000);
    const started = performance.now();
    expect(stripClientEnvelopes(input)).toBe('x'.repeat(4000).split('').join(' '));
    expect(performance.now() - started).toBeLessThan(limitMs * 4);
  });
});

describe('unknown tag counter', () => {
  const closed = (tag: string): string => `<${tag}>context</${tag}> do the thing`;

  it('counts only a closed, unlisted wrapper at the head of the last user message', () => {
    for (let i = 0; i < 3; i += 1) lastUserText(closed('foo-bar'));
    expect(listUnknownTags()).toEqual([{ tag: 'foo-bar', count: 3 }]);
  });

  it('ignores unclosed tags, HTML, generics and listed tags', () => {
    lastUserText('<foo-bar> just typing');
    lastUserText('<div>hello</div>');
    lastUserText('Array<string> is fine');
    lastUserText(closed('system-reminder'));
    lastUserText(closed('user_query'));
    expect(listUnknownTags(1)).toEqual([]);
  });

  it('does not count older messages of the history', () => {
    const body = {
      messages: [
        { role: 'user', content: closed('old-wrapper') },
        { role: 'assistant', content: 'ok' },
        { role: 'user', content: 'plain' },
      ],
    };
    parseConversation('anthropic', body);
    expect(listUnknownTags(1)).toEqual([]);
  });

  it('shows a tag only from the third sighting on', () => {
    lastUserText(closed('wrap-x'));
    lastUserText(closed('wrap-x'));
    expect(listUnknownTags()).toEqual([]);
    lastUserText(closed('wrap-x'));
    expect(listUnknownTags().map((row) => row.tag)).toEqual(['wrap-x']);
  });

  it('keeps at most 50 names, dropping the least recently seen', () => {
    const counter = new UnknownTagCounter();
    for (let i = 0; i < 60; i += 1) counter.note(closed(`tag-${String(i).padStart(2, '0')}`));
    const rows = counter.list(1, 100);
    expect(rows).toHaveLength(50);
    expect(rows.map((row) => row.tag)).not.toContain('tag-00');
    expect(rows.map((row) => row.tag)).toContain('tag-59');
  });

  it('stores names and counts only', () => {
    const counter = new UnknownTagCounter();
    counter.note('<secret-wrap>my password is hunter2</secret-wrap>');
    expect(JSON.stringify(counter.list(1, 10))).toBe('[{"tag":"secret-wrap","count":1}]');
  });

  it('never changes the parsed text', () => {
    const text = lastUserText(closed('foo-bar'));
    expect(text).toBe('<foo-bar>context</foo-bar> do the thing');
  });
});
