import { describe, expect, it, vi } from 'vitest';
import { probeInference } from '@/lib/provider-credentials/inference';
import { DIRECT_ATTEMPT, EgressError } from '@/lib/egress/types';
import { MIN_CALL_BUDGET_MS } from '@/lib/provider-credentials/probe-legs';

/**
 * The I/O half of the real-call leg (`spec.md` §3.3.5/§3.3.6): how many calls it makes,
 * how long it may take, and what it refuses to blame on the key.
 */

const SECRET = 'sk-probe-inference-secret-value';

function target(): { baseUrl: string; protocol: 'anthropic' | 'openai'; apiKey: string } {
  return { baseUrl: 'https://upstream.test', protocol: 'anthropic', apiKey: SECRET };
}

interface Answer {
  status?: number;
  body?: unknown;
  delayMs?: number;
  headers?: Record<string, string>;
  throws?: unknown;
}

/** A fetch that replays `answers` in order and counts the calls. */
function scripted(answers: Answer[]): typeof fetch & ReturnType<typeof vi.fn> {
  let index = 0;
  const impl = vi.fn(async () => {
    const answer = answers[Math.min(index, answers.length - 1)] ?? {};
    index += 1;
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    if (answer.throws) throw answer.throws;
    const body = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {});
    return new Response(body, { status: answer.status ?? 200, headers: answer.headers });
  });
  return impl as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const PONG = { content: [{ type: 'text', text: 'ping' }] };

describe('probeInference: the happy path', () => {
  it('sends one POST and reports the model it used', async () => {
    const fetchImpl = scripted([{ body: PONG }]);
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(probe).toMatchObject({
      name: 'inference',
      attempted: true,
      ok: true,
      model: 'claude-3-5-haiku-latest',
      status: 200,
    });
    expect(probe.message).toContain('chat check ok');
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ max_tokens: 1 });
  });

  it('never sends the key anywhere but the credential header', async () => {
    const fetchImpl = scripted([{ body: PONG }]);
    await probeInference({ target: target(), listed: ['claude-3-5-haiku-latest'], fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://upstream.test/v1/messages');
    const headers = init.headers as Record<string, string>;
    expect(Object.keys(headers).sort()).toEqual(['accept', 'anthropic-version', 'content-type', 'x-api-key']);
    expect(headers['x-api-key']).toBe(SECRET);
    expect(String(init.body)).not.toContain(SECRET);
  });
});

describe('probeInference: candidates', () => {
  it('moves to the second candidate when the first one is not allowed for this key', async () => {
    const fetchImpl = scripted([
      { status: 403, body: { error: { message: 'model_not_found: you do not have access to this model' } } },
      { body: PONG },
    ]);
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest'],
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(probe).toMatchObject({ ok: true, model: 'claude-3-5-sonnet-latest' });
  });

  it('does not blame the key when every candidate is denied', async () => {
    const denied = {
      status: 403,
      body: { error: { message: 'model_not_found: no access to this model' } },
    };
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest'],
      fetchImpl: scripted([denied]),
    });
    expect(probe).toMatchObject({ ok: false, inconclusive: true });
    expect(probe.verdict.kind).toBe('model_denied');
  });

  it('makes no call at all without a candidate model', async () => {
    const fetchImpl = scripted([{ body: PONG }]);
    const probe = await probeInference({
      target: target(),
      listed: [],
      fallbackModel: null,
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(probe).toMatchObject({ attempted: false, inconclusive: true, reason: 'no_model' });
  });
});

describe('probeInference: the payload retry', () => {
  it('retries once with max_completion_tokens when OpenAI rejects max_tokens', async () => {
    const fetchImpl = scripted([
      { status: 400, body: { error: { message: 'unsupported parameter: max_tokens' } } },
      { body: { choices: [{ message: { content: 'ping' } }] } },
    ]);
    const probe = await probeInference({
      target: { ...target(), protocol: 'openai' },
      listed: ['gpt-4o-mini'],
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [, second] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(String(second.body))).toMatchObject({ max_completion_tokens: 1 });
    expect(probe.ok).toBe(true);
  });

  it('does not retry the payload on the anthropic protocol (there is only one shape)', async () => {
    const fetchImpl = scripted([
      { status: 400, body: { error: { message: 'unsupported parameter: max_tokens' } } },
    ]);
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(probe).toMatchObject({ ok: false, inconclusive: true });
  });
});

describe('probeInference: one shared deadline (AC-17)', () => {
  it('stops sending when the shared budget cannot pay for another call', async () => {
    const perCallMs = 1_600;
    const fetchImpl = scripted([
      {
        status: 400,
        delayMs: perCallMs,
        body: { error: { message: 'unsupported parameter: max_tokens' } },
      },
    ]);
    const startedAt = Date.now();
    const probe = await probeInference({
      target: { ...target(), protocol: 'openai' },
      listed: ['gpt-4o-mini', 'gpt-4.1-mini'],
      fetchImpl,
      timeoutMs: 5_000,
    });
    const elapsed = Date.now() - startedAt;
    // Call 1 (payload complaint) + call 2 (the retry): after that only ~1.8 s is left, which
    // is below the floor for starting a new request, so the second candidate is skipped.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(elapsed).toBeLessThan(5_000);
    expect(probe).toMatchObject({ attempted: true, inconclusive: true });
  });

  it('reports a budget too small to call anything as "not attempted"', async () => {
    const fetchImpl = scripted([{ body: PONG }]);
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl,
      timeoutMs: MIN_CALL_BUDGET_MS - 1,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(probe).toMatchObject({ attempted: false, inconclusive: true, reason: 'timeout' });
  });
});

describe('probeInference: failures that decide, and failures that do not', () => {
  it('books a 402 as out of credit', async () => {
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl: scripted([
        { status: 402, body: { error: { type: 'billing_error', message: 'credit balance is too low' } } },
      ]),
    });
    expect(probe.verdict.kind).toBe('exhausted');
    expect(probe.message.startsWith('no credit left')).toBe(true);
  });

  it('books a 401 as an invalid key and a 500 as a transport error', async () => {
    const listed = ['claude-3-5-haiku-latest'];
    expect(
      (await probeInference({ target: target(), listed, fetchImpl: scripted([{ status: 401 }]) }))
        .verdict.kind,
    ).toBe('invalid');
    expect(
      (await probeInference({ target: target(), listed, fetchImpl: scripted([{ status: 500 }]) }))
        .verdict.kind,
    ).toBe('error');
  });

  it('turns a thrown network error into a transport verdict without the key in it', async () => {
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl: scripted([{ throws: new TypeError(`connect failed for ${SECRET}`) }]),
    });
    expect(probe.verdict.kind).toBe('error');
    expect(probe.message).toContain('unreachable');
    expect(probe.message).not.toContain(SECRET);
  });

  it('turns a timeout into a transport verdict', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl: scripted([{ throws: timeout }]),
    });
    expect(probe).toMatchObject({ ok: false, inconclusive: false });
    expect(probe.verdict.kind).toBe('error');
  });

  it('never blames the key for a tunnel that cannot be dialed', async () => {
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl: scripted([{ throws: new EgressError('no node') }]),
      egress: DIRECT_ATTEMPT,
    });
    expect(probe).toMatchObject({ attempted: false, inconclusive: true });
    expect(probe.message).toContain('egress node');
  });

  it('scrubs the key out of the preview it keeps', async () => {
    const probe = await probeInference({
      target: target(),
      listed: ['claude-3-5-haiku-latest'],
      fetchImpl: scripted([
        { status: 400, body: { error: { message: `this key ${SECRET} is not allowed here` } } },
      ]),
    });
    expect(probe.message).not.toContain(SECRET);
    expect(probe.message).toContain('[redacted]');
  });
});
