import { describe, expect, it } from 'vitest';
import {
  PROBE_MAX_TOKENS,
  buildProbeChatAltBody,
  buildProbeChatBody,
  buildProbeMessagesBody,
  chooseProbeModels,
  classifyProbeAnswer,
  isParameterComplaint,
  rankProbeModels,
  readCompletion,
} from '@/lib/provider-credentials/inference-payload';

/**
 * `spec.md` §3.3.1-§3.3.4 as executable rules: which model a probe calls, what it sends,
 * and - the part that decides whether a good key survives - what an answer means.
 */

describe('rankProbeModels', () => {
  it('drops models that cannot answer a chat message', () => {
    const ranked = rankProbeModels(
      ['text-embedding-3-small', 'whisper-1', 'dall-e-3', 'tts-1', 'gpt-4o-mini'],
      'openai',
    );
    expect(ranked).toEqual(['gpt-4o-mini']);
  });

  it('puts a cheap model of the provider family first, keeping the listed order inside a tier', () => {
    const ranked = rankProbeModels(
      ['gpt-4o', 'gpt-4o-mini', 'o3-mini', 'some-unknown-model'],
      'openai',
    );
    expect(ranked.slice(0, 2)).toEqual(['gpt-4o-mini', 'o3-mini']);
    expect(ranked.at(-1)).toBe('some-unknown-model');
  });

  it('prefers the provider family over a chat-shaped stranger', () => {
    const ranked = rankProbeModels(['deepseek-chat', 'claude-3-5-haiku-latest'], 'anthropic');
    expect(ranked[0]).toBe('claude-3-5-haiku-latest');
  });

  it('drops a duplicate and an over-long id', () => {
    const ranked = rankProbeModels(['gpt-4o-mini', 'gpt-4o-mini', 'x'.repeat(201)], 'openai');
    expect(ranked).toEqual(['gpt-4o-mini']);
  });
});

describe('chooseProbeModels', () => {
  it('takes at most two listed models', () => {
    const choices = chooseProbeModels(
      ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'gpt-3.5-turbo'],
      'openai',
      'gpt-4o-mini-fallback',
    );
    expect(choices).toHaveLength(2);
    expect(choices.every((choice) => choice.source === 'listed')).toBe(true);
  });

  it('uses the configured default only when no model of the provider family was listed', () => {
    const fallback = 'claude-3-5-haiku-latest';
    expect(chooseProbeModels(['claude-3-5-sonnet-latest'], 'anthropic', fallback)).toEqual([
      { modelId: 'claude-3-5-sonnet-latest', source: 'listed' },
    ]);
    expect(chooseProbeModels(['deepseek-chat'], 'anthropic', fallback)).toEqual([
      { modelId: 'deepseek-chat', source: 'listed' },
      { modelId: fallback, source: 'default' },
    ]);
  });

  it('falls back to the default when the list is empty or useless', () => {
    expect(chooseProbeModels([], 'openai', 'gpt-4o-mini')).toEqual([
      { modelId: 'gpt-4o-mini', source: 'default' },
    ]);
    expect(chooseProbeModels(['text-embedding-3-large'], 'openai', 'gpt-4o-mini')).toEqual([
      { modelId: 'gpt-4o-mini', source: 'default' },
    ]);
  });

  it('returns nothing when there is neither a listed nor a default model', () => {
    expect(chooseProbeModels([], 'anthropic', null)).toEqual([]);
  });
});

describe('probe payloads', () => {
  it('sends exactly model, max_tokens and one message (anthropic adds no stream field)', () => {
    const body = buildProbeMessagesBody('claude-3-5-haiku-latest');
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model']);
    expect(body.max_tokens).toBe(PROBE_MAX_TOKENS);
    expect(body.messages).toEqual([{ role: 'user', content: 'ping' }]);
  });

  it('asks an OpenAI-compatible upstream for a non-streaming answer', () => {
    const body = buildProbeChatBody('gpt-4o-mini');
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream']);
    expect(body.stream).toBe(false);
  });

  it('offers max_completion_tokens as the one degraded payload', () => {
    const body = buildProbeChatAltBody('o3-mini');
    expect(Object.keys(body).sort()).toEqual([
      'max_completion_tokens',
      'messages',
      'model',
      'stream',
    ]);
  });
});

describe('readCompletion', () => {
  it('reads anthropic content and openai choices', () => {
    const anthropic = readCompletion('anthropic', '{"content":[{"type":"text","text":"pong"}]}');
    expect(anthropic).toEqual({ answered: true, errorMessage: null });
    const openai = readCompletion('openai', '{"choices":[{"message":{"content":"pong"}}]}');
    expect(openai).toEqual({ answered: true, errorMessage: null });
  });

  it('reports the error text of an error-shaped body', () => {
    expect(readCompletion('openai', '{"error":{"message":"boom"}}').errorMessage).toBe('boom');
    expect(readCompletion('openai', '{"error":"plain string"}').errorMessage).toBe('plain string');
  });

  it('treats an empty or unparsable body as no answer and no error', () => {
    expect(readCompletion('openai', '{}')).toEqual({ answered: false, errorMessage: null });
    expect(readCompletion('openai', '<html>502</html>')).toEqual({
      answered: false,
      errorMessage: null,
    });
  });

  it('lets content win over an echoed error field', () => {
    const read = readCompletion(
      'anthropic',
      '{"error":null,"content":[{"type":"text","text":"pong"}]}',
    );
    expect(read.answered).toBe(true);
  });
});

describe('classifyProbeAnswer: the judgment matrix', () => {
  const answer = (status: number, bodyText = '', extra: Record<string, unknown> = {}) =>
    classifyProbeAnswer({ protocol: 'anthropic', status, bodyText, ...extra });

  it('2xx with content is a pass', () => {
    expect(answer(200, '{"content":[{"type":"text","text":"pong"}]}')).toMatchObject({
      kind: 'ok',
      answered: true,
      decisive: false,
    });
  });

  it('2xx without content but with a quota word is a quota failure', () => {
    expect(answer(200, '{"error":{"message":"用户额度不足，请充值"}}')).toMatchObject({
      kind: 'exhausted',
      decisive: true,
      answered: false,
    });
    expect(answer(200, '{"error":{"code":"insufficient_quota"}}')).toMatchObject({
      kind: 'exhausted',
      decisive: true,
    });
  });

  it('2xx without content but with a bad-key word is an invalid key', () => {
    expect(answer(200, '{"error":{"message":"invalid api key provided"}}')).toMatchObject({
      kind: 'invalid',
      decisive: true,
    });
    expect(answer(200, '{"error":{"message":"该密钥已失效"}}')).toMatchObject({
      kind: 'invalid',
      decisive: true,
    });
  });

  it('2xx with any other error body decides nothing (a proxy wrapping its 5xx)', () => {
    const wrapped = answer(200, '{"error":{"message":"model overloaded"}}');
    expect(wrapped).toMatchObject({ kind: 'request', decisive: false, answered: false });
    expect(wrapped.kind).not.toBe('error');
  });

  it('401 is an invalid key, 402 is out of credit', () => {
    expect(answer(401)).toMatchObject({ kind: 'invalid', decisive: true });
    expect(answer(402)).toMatchObject({ kind: 'exhausted', decisive: true });
  });

  it('429 with a quota word is exhaustion, without one it is a rate limit', () => {
    expect(answer(429, '{"error":{"message":"exceeded your current quota"}}')).toMatchObject({
      kind: 'exhausted',
      decisive: true,
    });
    const limited = answer(429, '{"error":{"message":"slow down"}}', { retryAfter: '9' });
    expect(limited).toMatchObject({ kind: 'rate_limited', decisive: true });
    expect(limited.retryAfterMs).toBe(9_000);
  });

  it('403 with a quota word is exhaustion, a model wording is a model problem, else invalid', () => {
    expect(answer(403, '{"error":{"message":"billing hard limit reached"}}')).toMatchObject({
      kind: 'exhausted',
      decisive: true,
    });
    expect(
      answer(403, '{"error":{"message":"Your API key does not have permission to use the specified model"}}'),
    ).toMatchObject({ kind: 'model_denied', decisive: false });
    expect(answer(403, '{"error":{"message":"forbidden"}}')).toMatchObject({
      kind: 'invalid',
      decisive: true,
    });
  });

  it('400 naming a payload field is a parameter complaint, not a verdict', () => {
    const complaint = answer(400, '{"error":{"message":"unsupported parameter: max_tokens"}}');
    expect(complaint).toMatchObject({
      kind: 'request',
      decisive: false,
      parameterComplaint: true,
    });
    expect(isParameterComplaint('max_completion_tokens is not supported')).toBe(true);
  });

  it('400 naming the key is an invalid key, anything else is a request problem', () => {
    expect(answer(400, '{"error":{"message":"invalid api key"}}')).toMatchObject({
      kind: 'invalid',
      decisive: true,
    });
    expect(answer(400, '{"error":{"message":"messages: field required"}}')).toMatchObject({
      kind: 'request',
      decisive: false,
    });
  });

  it('404 with a model wording is a model problem, an HTML 404 is a request problem', () => {
    expect(
      answer(404, '{"error":{"message":"model_not_found"}}', { contentType: 'application/json' }),
    ).toMatchObject({ kind: 'model_denied', decisive: false });
    expect(answer(404, '<html>404</html>', { contentType: 'text/html' })).toMatchObject({
      kind: 'request',
      decisive: false,
    });
  });

  it('405 and 501 are unsupported endpoints, never a verdict', () => {
    expect(answer(405)).toMatchObject({ kind: 'request', decisive: false });
    expect(answer(501)).toMatchObject({ kind: 'request', decisive: false });
  });

  it('408 and 5xx are transport failures and DO decide', () => {
    expect(answer(408)).toMatchObject({ kind: 'error', decisive: true });
    expect(answer(500, '{"error":{"message":"model overloaded"}}')).toMatchObject({
      kind: 'error',
      decisive: true,
    });
    expect(answer(503)).toMatchObject({ kind: 'error', decisive: true });
  });

  it('never treats an unknown status as a verdict', () => {
    for (const status of [302, 418]) {
      expect(answer(status), String(status)).toMatchObject({ kind: 'request', decisive: false });
    }
  });

  it('does not let a 200 body produce `error` - only a status or the transport may (AC-18)', () => {
    const body = '{"type":"error","error":{"type":"server_error","message":"internal error"}}';
    const at200 = classifyProbeAnswer({ protocol: 'openai', status: 200, bodyText: body });
    const at500 = classifyProbeAnswer({ protocol: 'openai', status: 500, bodyText: body });
    expect(at200).toMatchObject({ kind: 'request', decisive: false });
    expect(at500).toMatchObject({ kind: 'error', decisive: true });
  });
});

describe('classifyProbeAnswer: the English word lists did not move', () => {
  /** These are the spellings live traffic has always classified as `exhausted`. */
  const quotaBodies = [
    '{"error":{"code":"insufficient_quota"}}',
    '{"error":{"type":"billing_error"}}',
    '{"error":{"message":"Your credit balance is too low"}}',
    '{"error":{"message":"quota exceeded"}}',
    '{"error":{"message":"You exceeded your current quota"}}',
  ];

  it('still reads every historical quota body the same way on 429/403', () => {
    for (const body of quotaBodies) {
      expect(classifyProbeAnswer({ protocol: 'openai', status: 429, bodyText: body }).kind, body).toBe(
        'exhausted',
      );
      expect(classifyProbeAnswer({ protocol: 'openai', status: 403, bodyText: body }).kind, body).toBe(
        'exhausted',
      );
    }
  });

  it('still reads an ordinary 429 as a rate limit', () => {
    expect(
      classifyProbeAnswer({ protocol: 'openai', status: 429, bodyText: '{"error":"too many requests"}' })
        .kind,
    ).toBe('rate_limited');
  });
});
