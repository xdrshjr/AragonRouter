import { describe, expect, it } from 'vitest';
import {
  classifyUpstreamStatus,
  createSseModelRewriter,
  rewriteModelInJsonText,
  rewriteModelInSseLine,
  rewriteRequestBody,
} from '@/lib/upstream';

/**
 * C-ROUTE-RELAY, pure half: the body shaper and the model-name rewriter.
 *
 * These are the two places the "one public name in front of many upstream models"
 * promise is kept or broken, so they are tested without a database, a request or a
 * fetch: every rule below is a statement about bytes.
 */

describe('rewriteRequestBody: upstream model name and system prompt', () => {
  it('always names the upstream model and never mutates the client body', () => {
    const body = { model: 'public-pool', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] };
    const frozen = JSON.parse(JSON.stringify(body));
    const rewritten = rewriteRequestBody({
      protocol: 'anthropic',
      body,
      upstreamModelId: 'claude-3-5-sonnet',
      systemPrompt: null,
    });
    expect(rewritten.model).toBe('claude-3-5-sonnet');
    expect(body).toEqual(frozen);
    expect(rewritten).not.toBe(body);
    expect(rewritten.messages).toBe(body.messages);
  });

  it('concatenates an anthropic string system prompt, route prompt first', () => {
    const rewritten = rewriteRequestBody({
      protocol: 'anthropic',
      body: { model: 'pool', system: 'client instructions' },
      upstreamModelId: 'up-a',
      systemPrompt: '  You are the pool.  ',
    });
    expect(rewritten.system).toBe('You are the pool.\n\nclient instructions');
  });

  it('prepends a text block to an anthropic system prompt array', () => {
    const blocks = [{ type: 'text', text: 'client instructions' }];
    const rewritten = rewriteRequestBody({
      protocol: 'anthropic',
      body: { model: 'pool', system: blocks },
      upstreamModelId: 'up-a',
      systemPrompt: 'You are the pool.',
    });
    expect(rewritten.system).toEqual([
      { type: 'text', text: 'You are the pool.' },
      { type: 'text', text: 'client instructions' },
    ]);
    // The client's array is untouched: a failover re-shapes the same parsed body.
    expect(blocks).toEqual([{ type: 'text', text: 'client instructions' }]);
  });

  it('sets an anthropic system prompt that the client never sent', () => {
    const rewritten = rewriteRequestBody({
      protocol: 'anthropic',
      body: { model: 'pool', messages: [] },
      upstreamModelId: 'up-a',
      systemPrompt: 'You are the pool.',
    });
    expect(rewritten.system).toBe('You are the pool.');
  });

  it('unshifts an openai system message', () => {
    const messages = [{ role: 'user', content: 'hi' }];
    const rewritten = rewriteRequestBody({
      protocol: 'openai',
      body: { model: 'pool', messages },
      upstreamModelId: 'up-a',
      systemPrompt: 'You are the pool.',
    });
    expect(rewritten.messages).toEqual([
      { role: 'system', content: 'You are the pool.' },
      { role: 'user', content: 'hi' },
    ]);
    expect(messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('leaves a malformed openai message list alone instead of inventing one', () => {
    const rewritten = rewriteRequestBody({
      protocol: 'openai',
      body: { model: 'pool', messages: 'not-a-list' },
      upstreamModelId: 'up-a',
      systemPrompt: 'You are the pool.',
    });
    expect(rewritten.messages).toBe('not-a-list');
  });

  it.each([null, '', '   ', '\n\t '])('does not touch the body for an empty prompt (%o)', (prompt) => {
    const body = { model: 'pool', system: 'client instructions', messages: [] };
    const rewritten = rewriteRequestBody({
      protocol: 'anthropic',
      body,
      upstreamModelId: 'up-a',
      systemPrompt: prompt,
    });
    expect(rewritten.system).toBe('client instructions');
    expect(Object.keys(rewritten).sort()).toEqual(['messages', 'model', 'system']);
  });
});

describe('classifyUpstreamStatus: what failover treats as retryable', () => {
  it('accepts 2xx and the null-body statuses as success', () => {
    for (const status of [200, 201, 204, 205, 299, 304]) {
      expect(classifyUpstreamStatus(status), String(status)).toBe('success');
    }
  });

  it('retries the transient failures', () => {
    for (const status of [408, 429, 500, 502, 503, 504, 599]) {
      expect(classifyUpstreamStatus(status), String(status)).toBe('retry');
    }
  });

  it('gives up on a non-429 4xx, because the request is the problem', () => {
    for (const status of [400, 401, 403, 404, 409, 413, 422]) {
      expect(classifyUpstreamStatus(status), String(status)).toBe('final');
    }
  });

  it('treats an out-of-range status as a broken upstream, not a client error', () => {
    for (const status of [100, 103, 600, 0]) {
      expect(classifyUpstreamStatus(status), String(status)).toBe('retry');
    }
  });
});

describe('rewriteModelInJsonText / rewriteModelInSseLine', () => {
  it('rewrites a top-level model and returns null when there is nothing to rewrite', () => {
    expect(rewriteModelInJsonText('{"model":"claude-3","id":"m"}', 'pool')).toBe(
      '{"model":"pool","id":"m"}',
    );
    expect(rewriteModelInJsonText('{"model":"pool"}', 'pool')).toBeNull();
    expect(rewriteModelInJsonText('{"id":"m"}', 'pool')).toBeNull();
  });

  it('rewrites the anthropic message envelope model', () => {
    const input = JSON.stringify({
      type: 'message_start',
      message: { id: 'msg_1', model: 'claude-3', usage: { input_tokens: 4 } },
    });
    const rewritten = rewriteModelInJsonText(input, 'pool');
    expect(rewritten).not.toBeNull();
    expect(JSON.parse(rewritten as string).message.model).toBe('pool');
  });

  it('returns null for anything it cannot parse, so the bytes are forwarded as they are', () => {
    for (const text of ['not json', '', '[]', 'null', '{']) {
      expect(rewriteModelInJsonText(text, 'pool'), text).toBeNull();
    }
  });

  it('keeps the data: prefix and the surrounding whitespace of an SSE line', () => {
    expect(rewriteModelInSseLine('data: {"model":"claude-3"}', 'pool')).toBe(
      'data: {"model":"pool"}',
    );
    expect(rewriteModelInSseLine('data:{"model":"claude-3"}\r', 'pool')).toBe(
      'data:{"model":"pool"}\r',
    );
    expect(rewriteModelInSseLine('data:  {"model":"claude-3"}  ', 'pool')).toBe(
      'data:  {"model":"pool"}  ',
    );
  });

  it('leaves every non-model SSE line to the passthrough path', () => {
    for (const line of [
      'event: message_start',
      'id: 1',
      ': keep-alive comment',
      'data: [DONE]',
      'data: not-json',
      'data: {"model":"pool"}',
      'data',
      '',
    ]) {
      expect(rewriteModelInSseLine(line, 'pool'), line).toBeNull();
    }
  });
});

describe('createSseModelRewriter: byte-safe line rewriting', () => {
  it('rewrites a payload that arrives split across chunks', () => {
    const seen: string[] = [];
    const rewriter = createSseModelRewriter('pool', (payload) => seen.push(payload));
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    const first = rewriter.push(encoder.encode('data: {"type":"message_start","message":{"mod'));
    expect(first).toEqual([]);
    const second = rewriter.push(encoder.encode('el":"claude-3"}}\n\n'));
    const text = second.map((piece) => decoder.decode(piece)).join('');

    expect(text).toBe('data: {"type":"message_start","message":{"model":"pool"}}\n\n');
    expect(seen).toEqual(['{"type":"message_start","message":{"model":"pool"}}']);
  });

  it('forwards an unparseable line and an invalid UTF-8 line untouched', () => {
    const rewriter = createSseModelRewriter('pool', () => undefined);
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    const broken = rewriter.push(encoder.encode('data: not-json\n'));
    expect(broken.map((piece) => decoder.decode(piece)).join('')).toBe('data: not-json\n');

    const invalid = new Uint8Array([...encoder.encode('data: {"model":"x","raw":"'), 0xff, ...encoder.encode('"}\n')]);
    const passed = rewriter.push(invalid);
    expect(passed[0]).toEqual(invalid.subarray(0, invalid.byteLength - 1));
    expect(passed[1]).toEqual(new Uint8Array([0x0a]));
  });

  it('flushes a trailing line that never got a terminator', () => {
    const rewriter = createSseModelRewriter('pool', () => undefined);
    const decoder = new TextDecoder();
    rewriter.push(new TextEncoder().encode('data: {"model":"claude-3"}'));
    const flushed = rewriter.flush().map((piece) => decoder.decode(piece)).join('');
    expect(flushed).toBe('data: {"model":"pool"}');
    expect(rewriter.flush()).toEqual([]);
  });
});
