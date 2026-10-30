import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  jsonResponse,
  logRows,
  makeRoute,
  openaiProvider,
  recordingFetch,
  sseResponse,
  target,
} from './fixtures';

/**
 * C-ROUTE-RELAY, response half: the client only ever sees the public model name.
 *
 * Two rules decide every case below. Only a route hit rewrites anything (no route: the
 * bytes are the upstream's), and a rewrite that cannot be made safely is not made at
 * all - leaking the upstream name is always better than corrupting a stream.
 */

const STREAM_BODY = {
  model: 'pool-primary',
  max_tokens: 16,
  stream: true,
  messages: [{ role: 'user', content: 'hi' }],
};

const PLAIN_BODY = {
  model: 'pool-primary',
  max_tokens: 16,
  messages: [{ role: 'user', content: 'hi' }],
};

describe('relay(): non-streaming response model rewriting', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rewrites every model field and leaves the rest of the document identical', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const upstream = recordingFetch([
      jsonResponse({
        id: 'msg_1',
        type: 'message',
        model: 'claude-3-5-sonnet',
        content: [{ type: 'text', text: 'hello' }],
        usage: { input_tokens: 3, output_tokens: 4 },
      }),
    ]);

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', PLAIN_BODY),
      body: PLAIN_BODY,
      fetchImpl: upstream,
    });

    const payload = JSON.parse(await result.response.text());
    expect(payload).toEqual({
      id: 'msg_1',
      type: 'message',
      model: 'pool-primary',
      content: [{ type: 'text', text: 'hello' }],
      usage: { input_tokens: 3, output_tokens: 4 },
    });
    // The rewritten length never reaches the client as a stale Content-Length.
    expect(result.response.headers.get('content-length')).toBeNull();
  });

  it('leaves a body without a model field, and a body that is not JSON, byte-identical', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });

    const noModel = JSON.stringify({ id: 'msg_1', content: [] });
    const first = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', PLAIN_BODY),
      body: PLAIN_BODY,
      fetchImpl: recordingFetch([new Response(noModel, { status: 200 })]),
    });
    expect(await first.response.text()).toBe(noModel);

    const notJson = 'upstream said no';
    const second = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', PLAIN_BODY),
      body: PLAIN_BODY,
      fetchImpl: recordingFetch([new Response(notJson, { status: 200 })]),
    });
    expect(await second.response.text()).toBe(notJson);
  });

  it('passes an over-budget body through untouched instead of losing bytes', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const huge = JSON.stringify({ model: 'claude-3-5-sonnet', filler: 'x'.repeat(4096) });
    process.env.MAX_BUFFERED_RESPONSE_BYTES = '1024';
    try {
      const result = await relay({
        protocol: 'anthropic',
        request: clientRequest('anthropic', PLAIN_BODY),
        body: PLAIN_BODY,
        fetchImpl: recordingFetch([new Response(huge, { status: 200 })]),
      });
      expect(await result.response.text()).toBe(huge);
      // The row is still written; only the token counts are missing.
      expect(logRows()[0]).toMatchObject({ model: 'pool-primary', attempts: 1 });
    } finally {
      delete process.env.MAX_BUFFERED_RESPONSE_BYTES;
    }
  });

  it('rewrites the openai chunk shape as well', async () => {
    const provider = openaiProvider();
    makeRoute({
      publicModelId: 'pool-openai',
      targets: [target(provider, 'gpt-4o')],
    });
    const body = { model: 'pool-openai', messages: [{ role: 'user', content: 'hi' }] };
    const result = await relay({
      protocol: 'openai',
      request: clientRequest('openai', body),
      body,
      fetchImpl: recordingFetch([
        jsonResponse({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          model: 'gpt-4o',
          choices: [{ index: 0, message: { role: 'assistant', content: 'hi' } }],
        }),
      ]),
    });
    const payload = JSON.parse(await result.response.text());
    expect(payload.model).toBe('pool-openai');
    expect(payload.choices).toHaveLength(1);
  });

  it('keeps a body-less upstream status body-less and logs that exact status', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', PLAIN_BODY),
      body: PLAIN_BODY,
      fetchImpl: recordingFetch([new Response(null, { status: 204 })]),
    });

    expect(result.response.status).toBe(204);
    expect(result.response.body).toBeNull();
    expect(logRows()[0]).toMatchObject({ status: 204, error: null, attempts: 1 });
  });
});

describe('relay(): streaming response model rewriting', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rewrites message_start and every chunk, and keeps every other byte', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const firstEvent =
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","model":"claude-3-5-sonnet","usage":{"input_tokens":11}}}\n\n';
    const delta =
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"},"model":"claude-3-5-sonnet"}\n\n';
    const last = 'data: {"type":"message_delta","usage":{"output_tokens":7}}\n\n';

    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', STREAM_BODY),
      body: STREAM_BODY,
      fetchImpl: recordingFetch([sseResponse([firstEvent, delta, last])]),
    });

    const text = await result.response.text();
    expect(text).not.toContain('claude-3-5-sonnet');
    expect(text).toContain('"model":"pool-primary"');
    expect(text).toContain('event: message_start');
    expect(text).toContain('"usage":{"input_tokens":11}');
    expect(text).toContain('event: content_block_delta');
    expect(text).toContain('"text":"hi"');
    expect(text).toContain('data: {"type":"message_delta","usage":{"output_tokens":7}}');

    const row = logRows()[0];
    expect(row).toMatchObject({
      model: 'pool-primary',
      route_model: 'pool-primary',
      upstream_model: 'claude-3-5-sonnet',
      attempts: 1,
      stream: 1,
      input_tokens: 11,
      output_tokens: 7,
      status: 200,
    });
  });

  it('rewrites a payload split across chunk boundaries', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', STREAM_BODY),
      body: STREAM_BODY,
      fetchImpl: recordingFetch([
        sseResponse(['data: {"type":"message_start","message":{"mod', 'el":"claude-3-5-sonnet"}}\n\n']),
      ]),
    });

    expect(await result.response.text()).toBe(
      'data: {"type":"message_start","message":{"model":"pool-primary"}}\n\n',
    );
  });

  it('forwards an unparseable chunk and the [DONE] sentinel untouched', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    const chunks = ['data: not-json\n\n', ': keep-alive\n\n', 'data: [DONE]\n\n'];
    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', STREAM_BODY),
      body: STREAM_BODY,
      fetchImpl: recordingFetch([sseResponse(chunks)]),
    });

    expect(await result.response.text()).toBe(chunks.join(''));
  });

  it('keeps an openai stream usable while rewriting its model field', async () => {
    const provider = openaiProvider();
    makeRoute({
      publicModelId: 'pool-openai',
      targets: [target(provider, 'gpt-4o')],
    });
    const body = { ...STREAM_BODY, model: 'pool-openai', messages: [{ role: 'user', content: 'hi' }] };
    const chunks = [
      'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","choices":[]}\n\n',
      'data: {"id":"1","object":"chat.completion.chunk","model":"gpt-4o","usage":{"prompt_tokens":5,"completion_tokens":6}}\n\n',
      'data: [DONE]\n\n',
    ];
    const result = await relay({
      protocol: 'openai',
      request: clientRequest('openai', body),
      body,
      fetchImpl: recordingFetch([sseResponse(chunks)]),
    });

    const text = await result.response.text();
    expect(text).not.toContain('gpt-4o');
    expect(text.split('data: [DONE]')).toHaveLength(2);
    expect(logRows()[0]).toMatchObject({ input_tokens: 5, output_tokens: 6, stream: 1 });
  });

  it('does not rewrite when the requested model is not a route', async () => {
    const provider = anthropicProvider();
    const body = { ...STREAM_BODY, model: 'claude-3-5-sonnet' };
    const chunks = ['data: {"type":"message_start","message":{"model":"claude-3-5-sonnet"}}\n\n'];
    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', body),
      body,
      fetchImpl: recordingFetch([sseResponse(chunks)]),
    });

    expect(await result.response.text()).toBe(chunks.join(''));
    const row = logRows()[0];
    expect(row).toMatchObject({ route_id: null, route_model: null, upstream_model: null });
  });
});
