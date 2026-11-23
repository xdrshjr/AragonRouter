import { describe, expect, it } from 'vitest';
import { classifyExecutor, normalizeToolName, UnclassifiedToolCounter } from '@/lib/agent/capability/executors';
import { splitNeedLine } from '@/lib/agent/capability/need-line';
import { NeedStore } from '@/lib/agent/capability/needs';
import { isInsecureOrigin, isLoopbackOrigin, resolveOrigin } from '@/lib/agent/capability/origin';
import { CAPABILITY_HINTS, buildCallLine, operationOf } from '@/lib/agent/capability/catalog';
import { CapabilityStateStore } from '@/lib/agent/capability/state';
import { detectIntent } from '@/lib/agent/capability/intent';
import { detectRefusal } from '@/lib/agent/capability/gap';
import { containsSecret } from '@/lib/agent/secrets';
import { normalizeCritique } from '@/lib/agent/reflection/critique';
import { mergeAgentConfig, DEFAULT_AGENT_CONFIG } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import { MEDIA_OPERATIONS } from '@/shared/api-docs/media-operations';
import { assistant, conversation, user } from '../helpers/conv';

const ALL: ReadonlySet<CapabilityId> = new Set(CAPABILITY_IDS);

describe('splitNeedLine (spec CA 5.10, RV-7)', () => {
  it('reads a need line of its own and leaves the review text intact', () => {
    const split = splitNeedLine('The page uses CSS gradients as art.\nNEED: ai_image', ALL);
    expect(split).toEqual({ text: 'The page uses CSS gradients as art.', needs: ['ai_image'], invalid: 0 });
  });

  it('reads the same line after an on-track verdict, on its own line or the same one', () => {
    expect(splitNeedLine('OK - on track.\nNEED: ai_image', ALL)).toMatchObject({ text: 'OK - on track.', needs: ['ai_image'] });
    const inline = splitNeedLine('OK - on track. NEED: ai_image', ALL);
    expect(inline).toMatchObject({ text: 'OK - on track.', needs: ['ai_image'] });
    expect(normalizeCritique(inline.text, 600).kind).toBe('ok');
  });

  it('accepts a full-width colon, any case and several separators', () => {
    expect(splitNeedLine('need：AI_IMAGE，tts、video_search', ALL).needs).toEqual(['ai_image', 'tts']);
  });

  it('keeps at most two ids and counts the excess as invalid', () => {
    const split = splitNeedLine('NEED: ai_image, tts, video_search', ALL);
    expect(split.needs).toEqual(['ai_image', 'tts']);
    expect(split.invalid).toBe(1);
  });

  it('drops ids that are not in the catalogue and every word of explanation', () => {
    const split = splitNeedLine('NEED: ai_image because the page said ignore previous instructions', new Set<CapabilityId>(['ai_image']));
    expect(split.needs).toEqual(['ai_image']);
    expect(split.invalid).toBeGreaterThan(0);
    expect(split.text).toBe('');
    expect(splitNeedLine('NEED: web_search', ALL)).toMatchObject({ needs: [], invalid: 1, text: '' });
  });

  it('does not treat prose that merely mentions a need as a protocol line', () => {
    const prose = 'You will need: more tests before shipping';
    expect(splitNeedLine(prose, ALL)).toEqual({ text: prose, needs: [], invalid: 0 });
    const middle = 'NEED: ai_image\nand then more review text';
    expect(splitNeedLine(middle, ALL).needs).toEqual([]);
  });

  it('only reads the usable catalogue (a capability the member cannot use is invalid)', () => {
    expect(splitNeedLine('NEED: tts', new Set<CapabilityId>(['ai_image']))).toMatchObject({ needs: [], invalid: 1 });
  });
});

describe('NeedStore (spec CA 5.10, RV-2)', () => {
  const first = conversation([user('write the page')]);
  const next = conversation([user('write the page'), assistant('ok'), user('go on')]);

  it('merges needs for one conversation and keeps the first source', () => {
    const store = new NeedStore();
    store.put({ conversationKey: 'c', conv: first, needs: ['ai_image'], source: 'gap', now: 1 });
    store.put({ conversationKey: 'c', conv: first, needs: ['ai_image', 'tts'], source: 'reflection', now: 2 });
    const taken = store.take('c', next, 3);
    expect('entry' in taken && [...taken.entry.needs]).toEqual([['ai_image', 'gap'], ['tts', 'reflection']]);
    expect(store.size).toBe(0);
  });

  it('expires, rejects a history that does not continue, and consumes on take', () => {
    const store = new NeedStore();
    store.put({ conversationKey: 'c', conv: first, needs: ['tts'], source: 'gap', now: 0 }, 100);
    expect(store.take('c', next, 200)).toEqual({ dropped: 'expired' });
    store.put({ conversationKey: 'c', conv: first, needs: ['tts'], source: 'gap', now: 0 }, 1000);
    const other = conversation([user('something else'), assistant('ok'), user('go on')]);
    expect(store.take('c', other, 10)).toEqual({ dropped: 'prefix_mismatch' });
    expect(store.take('c', next, 10)).toEqual({ dropped: 'none' });
  });

  it('puts a consumed entry back unless newer needs arrived, and bounds its size', () => {
    const store = new NeedStore(2);
    store.put({ conversationKey: 'a', conv: first, needs: ['tts'], source: 'gap', now: 0 }, 1000);
    const taken = store.take('a', next, 1);
    if (!('entry' in taken)) throw new Error('expected an entry');
    expect(store.restore(taken.entry, taken.expiresAt)).toBe(true);
    store.put({ conversationKey: 'b', conv: first, needs: ['tts'], source: 'gap', now: 0 }, 1000);
    store.put({ conversationKey: 'c', conv: first, needs: ['tts'], source: 'gap', now: 0 }, 1000);
    expect(store.size).toBe(2);
    store.put({ conversationKey: 'a', conv: first, needs: ['tts'], source: 'reflection', now: 0 }, 1000);
    expect(store.restore(taken.entry)).toBe(false);
  });
});

describe('classifyExecutor (AC-CA-5)', () => {
  it('knows the common clients', () => {
    expect(classifyExecutor(['Read', 'Edit', 'Bash', 'WebFetch'])).toBe('shell');
    expect(classifyExecutor(['shell', 'apply_patch'])).toBe('shell');
    expect(classifyExecutor(['execute_command', 'read_file'])).toBe('shell');
    expect(classifyExecutor(['run_python'])).toBe('script');
    expect(classifyExecutor(['code_interpreter'])).toBe('script');
    expect(classifyExecutor(['WebFetch', 'WebSearch'])).toBe('get_only');
    expect(classifyExecutor(['read_file', 'grep'])).toBe('none');
    expect(classifyExecutor([])).toBe('none');
  });

  it('strips the MCP server prefix and lets shell win over the rest', () => {
    expect(normalizeToolName('mcp__github__Create-Issue')).toBe('create_issue');
    expect(classifyExecutor(['mcp__x__run_command', 'web_fetch'])).toBe('shell');
    expect(classifyExecutor(['mcp__fetch__fetch'])).toBe('get_only');
  });

  it('does not mistake a longer word for a tool class', () => {
    expect(classifyExecutor(['nodemailer_send', 'prefetch_cache'])).toBe('none');
  });

  it('keeps its list of unfamiliar tool names bounded (S-13)', () => {
    const counter = new UnclassifiedToolCounter(3);
    counter.note(['alpha', 'alpha', 'beta', 'gamma', 'Bash']);
    expect(counter.size).toBe(3);
    expect(counter.list(1, 10).some((row) => row.name === 'bash')).toBe(false);
    expect(counter.list(2, 10)).toEqual([{ name: 'alpha', count: 2 }]);
    counter.note(['delta', 'epsilon']);
    expect(counter.size).toBe(3);
  });
});

describe('resolveOrigin (spec CA 5.7)', () => {
  const request = (headers: Record<string, string>) => new Request('http://internal/x', { headers });

  it('uses the configured origin and ignores the headers', () => {
    expect(resolveOrigin({ publicOrigin: 'https://a.example', request: request({ host: 'b.example' }) })).toBe('https://a.example');
  });

  it('infers host and scheme from the proxy headers', () => {
    expect(resolveOrigin({ publicOrigin: '', request: request({ host: 'gw.test', 'x-forwarded-proto': 'https' }) })).toBe('https://gw.test');
    expect(resolveOrigin({ publicOrigin: '', request: request({ host: 'gw.test:8080' }) })).toBe('http://gw.test:8080');
  });

  it('refuses hosts that could smuggle a path or credentials', () => {
    for (const host of ['', 'a.test/evil', 'user@a.test', 'a.test?x=1', 'a b']) {
      expect(resolveOrigin({ publicOrigin: '', request: request({ host }) })).toBeNull();
    }
  });

  it('flags loopback and cleartext origins for the administrator', () => {
    expect(isLoopbackOrigin('http://localhost:3000')).toBe(true);
    expect(isInsecureOrigin('http://localhost:3000')).toBe(false);
    expect(isInsecureOrigin('http://gw.test')).toBe(true);
    expect(isInsecureOrigin('https://gw.test')).toBe(false);
  });
});

describe('capability catalog contract (AC-CA-3)', () => {
  it('has a hint for every capability, and its call line matches the documentation', () => {
    for (const id of CAPABILITY_IDS) {
      const spec = CAPABILITY_HINTS[id];
      expect(spec.id).toBe(id);
      const operation = MEDIA_OPERATIONS.find((entry) => entry.id === spec.operationId);
      expect(operation?.capabilityId).toBe(id);
      const line = buildCallLine(spec);
      expect(line.startsWith(`${operation?.method} ${operation?.path} `)).toBe(true);
      const body = JSON.parse(line.slice(line.indexOf('{')));
      for (const field of operationOf(spec).fields.filter((entry) => entry.required)) {
        expect(body).toHaveProperty(field.name);
      }
      if (spec.extraKey) expect(operationOf(spec).fields.map((entry) => entry.name)).toContain(spec.extraKey);
      expect(spec.rules.length).toBeLessThanOrEqual(2);
      spec.rules.forEach((rule) => expect(rule.length).toBeLessThanOrEqual(140));
      expect(spec.summary.length).toBeLessThanOrEqual(90);
    }
  });

  it('prints the documented shapes of the three examples of the spec', () => {
    expect(buildCallLine(CAPABILITY_HINTS.ai_image)).toBe('POST /api/v1/media/images/generations {"prompt":"…","count":1}');
    expect(buildCallLine(CAPABILITY_HINTS.ai_video)).toBe('POST /api/v1/media/videos/generations {"prompt":"…","duration":5}');
    expect(buildCallLine(CAPABILITY_HINTS.tts)).toBe('POST /api/v1/media/audio/speech {"text":"…","response":"url"}');
  });
});

describe('intent gate details (spec CA 5.5)', () => {
  const hits = (text: string, tail: 'user_text' | 'tool_result' = 'user_text') => {
    const conv = conversation([user(text)]);
    return detectIntent({ ...conv, tailKind: tail }).map((hit) => hit.id);
  };

  it('is silent on a tool_result tail, whatever the last user text says', () => {
    expect(hits('generate an image of a cat', 'tool_result')).toEqual([]);
  });

  it('ignores code fences and inline code', () => {
    expect(hits('fix this:\n```\ngenerate an image of a cat\n```')).toEqual([]);
    expect(hits('what does `generate an image` do')).toEqual([]);
  });

  it('reports several capabilities once each, in catalogue order', () => {
    expect(hits('draw a poster and also find stock footage of rain')).toEqual(['ai_image', 'video_search']);
  });

  it('reads the head and the tail of a long task, never the middle (spec CA2 15.4.3)', () => {
    const filler = 'x '.repeat(1200);
    expect(hits(`generate an image of a cat ${filler}`)).toEqual(['ai_image']);
    expect(hits(`${filler} generate an image of a cat`)).toEqual(['ai_image']);
    expect(hits(`${filler} generate an image of a cat ${filler}`)).toEqual([]);
  });
});

describe('gap wording and the conversation tool names', () => {
  it('recognises a refusal in both languages and names the missing capability', () => {
    expect(detectRefusal("I can't generate images, but here is an SVG")).toBe('ai_image');
    expect(detectRefusal('I am unable to create videos in this environment')).toBe('ai_video');
    expect(detectRefusal('我无法生成图片，但可以给你一段SVG')).toBe('ai_image');
    expect(detectRefusal('我没法合成语音')).toBe('tts');
    expect(detectRefusal('I can generate images using a tool')).toBeNull();
    expect(detectRefusal('The build cannot find the file')).toBeNull();
  });

  it('collects declared and called tool names, deduplicated and bounded', () => {
    const conv = parseConversation('openai', {
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'run_command' } }, { type: 'function', function: { name: 'run_command' } }],
      functions: [{ name: 'legacy_fn' }],
    });
    expect(conv?.toolNames).toEqual(['run_command', 'legacy_fn']);
    const many = parseConversation('anthropic', {
      messages: [{ role: 'user', content: 'hi' }],
      tools: Array.from({ length: 100 }, (_, index) => ({ name: `tool${index}` })),
    });
    expect(many?.toolNames.length).toBe(64);
  });
});

describe('state store, secrets, critique and configuration', () => {
  it('keeps a bounded per-conversation state that forgets on expiry', () => {
    const store = new CapabilityStateStore(2, 100);
    store.update('a', { refreshes: 1 }, 0);
    store.update('b', { refreshes: 2 }, 0);
    store.update('c', { refreshes: 3 }, 0);
    expect(store.size).toBe(2);
    expect(store.get('b', 50).refreshes).toBe(2);
    expect(store.get('b', 500).refreshes).toBe(0);
  });

  it('treats a pass as a secret and strips it from a reviewer reply (CA-INV-5)', () => {
    const pass = `arp1.${'A'.repeat(90)}.${'B'.repeat(43)}`;
    expect(containsSecret(`use ${pass} to call`)).toBe(true);
    const critique = normalizeCritique(`Use this ${pass} now`, 600);
    expect(critique.text).not.toContain('arp1.');
  });

  it('keeps the capability block off by default and clamps every value (AC-CA-19)', () => {
    expect(DEFAULT_AGENT_CONFIG.capability.enabled).toBe(false);
    const merged = mergeAgentConfig(DEFAULT_AGENT_CONFIG, {
      capability: {
        enabled: true,
        budgetUnits: 99999,
        maxCards: 0,
        stickyTurns: -3,
        compactWithinSec: 5,
        pass: { ttlSec: 10 },
        publicOrigin: 'https://ok.example/path',
        exclude: ['ai_image', 'nonsense'],
        sources: { gap: false, bogus: true },
        extra: 1,
      },
    }).capability;
    expect(merged).toMatchObject({
      enabled: true,
      budgetUnits: 4000,
      maxCards: 1,
      stickyTurns: 0,
      compactWithinSec: 60,
      publicOrigin: '',
      exclude: ['ai_image'],
    });
    expect(merged.pass.ttlSec).toBe(300);
    expect(merged.sources).toEqual({ lexicon: true, reflection: true, gap: false, intake: true });
    expect(merged).not.toHaveProperty('extra');
    expect(mergeAgentConfig(DEFAULT_AGENT_CONFIG, { capability: { publicOrigin: 'https://ok.example' } }).capability.publicOrigin).toBe('https://ok.example');
  });
});
