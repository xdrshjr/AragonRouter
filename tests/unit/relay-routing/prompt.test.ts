import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  errorResponse,
  jsonResponse,
  makeRoute,
  openaiProvider,
  recordingFetch,
  target,
} from './fixtures';

/**
 * C-ROUTE-RELAY: the system prompt as the *upstream* receives it.
 *
 * `shaping.test.ts` proves the shaper on a plain object; this file proves the relay
 * actually sends the shaped body, that a failover re-shapes the same client body without
 * accumulating prompts, and that an empty prompt leaves the body untouched on the wire.
 */

const PROMPT = 'You are the pool.';

describe('relay(): system prompt injection reaches the upstream body', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends an anthropic array prompt as one prepended text block, once per attempt', async () => {
    const first = anthropicProvider('primary');
    const second = anthropicProvider('standby');
    makeRoute({
      publicModelId: 'pool-array',
      systemPrompt: PROMPT,
      targets: [target(first, 'claude-3-haiku'), target(second, 'claude-3-opus')],
    });
    const body = {
      model: 'pool-array',
      max_tokens: 8,
      system: [{ type: 'text', text: 'client instructions' }],
      messages: [{ role: 'user', content: 'hi' }],
    };
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'overloaded' } }, 503),
      jsonResponse({ id: 'm', model: 'claude-3-opus' }),
    ]);

    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: upstream,
    });

    const expectedSystem = [
      { type: 'text', text: PROMPT },
      { type: 'text', text: 'client instructions' },
    ];
    // Both attempts carry exactly one injected block: the second attempt re-shapes the
    // client's body, it does not shape the shaped body.
    expect(upstream.calls).toHaveLength(2);
    expect(upstream.calls[0]?.body.system).toEqual(expectedSystem);
    expect(upstream.calls[1]?.body.system).toEqual(expectedSystem);
    // The client's parsed body is never mutated by the relay.
    expect(body.system).toEqual([{ type: 'text', text: 'client instructions' }]);
  });

  it('concatenates an anthropic string prompt ahead of the client system text', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-string',
      systemPrompt: PROMPT,
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const body = {
      model: 'pool-string',
      max_tokens: 8,
      system: 'client instructions',
      messages: [{ role: 'user', content: 'hi' }],
    };
    const upstream = recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-5-sonnet' })]);

    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: upstream,
    });

    expect(upstream.calls[0]?.body.system).toBe(`${PROMPT}\n\nclient instructions`);
  });

  it('supplies the anthropic system field when the client sent none', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-nosystem',
      systemPrompt: PROMPT,
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const body = { model: 'pool-nosystem', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] };
    const upstream = recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-5-sonnet' })]);

    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: upstream,
    });

    expect(upstream.calls[0]?.body.system).toBe(PROMPT);
  });

  it('unshifts exactly one openai system message and keeps the client turns in order', async () => {
    const provider = openaiProvider();
    makeRoute({
      publicModelId: 'pool-openai-prompt',
      systemPrompt: PROMPT,
      targets: [target(provider, 'gpt-4o')],
    });
    const body = {
      model: 'pool-openai-prompt',
      messages: [
        { role: 'system', content: 'client system' },
        { role: 'user', content: 'hi' },
      ],
    };
    const upstream = recordingFetch([jsonResponse({ id: 'm', model: 'gpt-4o' })]);

    await relay({
      protocol: 'openai',
      request: clientRequest('openai', body),
      body,
      fetchImpl: upstream,
    });

    expect(upstream.calls[0]?.body.messages).toEqual([
      { role: 'system', content: PROMPT },
      { role: 'system', content: 'client system' },
      { role: 'user', content: 'hi' },
    ]);
    expect(body.messages).toHaveLength(2);
  });

  it.each([null, '', '   '])('sends the client body untouched for an empty prompt (%o)', async (prompt) => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-noprompt',
      systemPrompt: prompt,
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const body = {
      model: 'pool-noprompt',
      max_tokens: 8,
      system: 'client instructions',
      messages: [{ role: 'user', content: 'hi' }],
    };
    const upstream = recordingFetch([jsonResponse({ id: 'm', model: 'claude-3-5-sonnet' })]);

    await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: upstream,
    });

    // Only the model name changes; the prompt path adds nothing at all.
    const sent = upstream.calls[0]?.body ?? {};
    expect(sent).toEqual({ ...body, model: 'claude-3-5-sonnet' });
    expect(Object.keys(sent).sort()).toEqual(['max_tokens', 'messages', 'model', 'system']);
  });
});
