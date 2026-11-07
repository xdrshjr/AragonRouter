import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import {
  getCredential,
  sendWithCredentialPool,
  type PoolSend,
  type PoolSendInput,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool, poolKeys } from '../provider-credentials/fixtures';

const MODELS = { data: [{ id: 'm1' }] };

function ok(): Response {
  return new Response(JSON.stringify(MODELS), { status: 200 });
}

function status(code: number, body = '{"error":"nope"}', headers: HeadersInit = {}): Response {
  return new Response(body, { status: code, headers });
}

/** A `send` that answers per call and remembers which key it was given. */
function scripted(answers: Array<Response | Error | (() => Response)>): PoolSend & {
  keys: string[];
} {
  const keys: string[] = [];
  const send = (async (apiKey: string): Promise<Response> => {
    keys.push(apiKey);
    const next = answers.shift();
    if (next === undefined) throw new Error('unexpected extra upstream call');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  }) as unknown as PoolSend & { keys: string[] };
  send.keys = keys;
  return send;
}

function input(
  fixture: ReturnType<typeof makePool>,
  send: PoolSend,
  extra: Partial<PoolSendInput> = {},
): PoolSendInput {
  return { provider: fixture.provider, budget: { remaining: 8 }, send, ...extra };
}

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  delete process.env.RELAY_ATTEMPT_HEADERS_TIMEOUT_MS;
});

describe('sendWithCredentialPool: rotate on the key, not on the request', () => {
  const failures: Array<[string, () => Response | Error]> = [
    ['429', () => status(429)],
    ['401', () => status(401)],
    ['402', () => status(402)],
    ['500', () => status(500)],
    ['a network error', () => new TypeError('fetch failed')],
  ];

  for (const [label, failure] of failures) {
    it(`moves to the next key after ${label}`, async () => {
      const pool = makePool({ keyCount: 3 });
      const send = scripted([failure(), ok()]);
      const outcome = await sendWithCredentialPool(input(pool, send));

      expect(outcome.served).toBe(true);
      expect(outcome.response?.status).toBe(200);
      expect(send.keys).toEqual([pool.keys[0], pool.keys[1]]);
      expect(outcome.upstreamCalls).toBe(2);
      expect(outcome.credential?.id).toBe(pool.ids[1]);
      expect(getCredential(pool.provider.id, pool.ids[0] as string)?.availability).toBe('cooling');
      expect(getCredential(pool.provider.id, pool.ids[1] as string)).toMatchObject({
        health: 'ok',
        successCount: 1,
      });
    });
  }

  it('sends the next request to the key that worked', async () => {
    const pool = makePool({ keyCount: 2 });
    await sendWithCredentialPool(input(pool, scripted([status(429), ok()])));
    const send = scripted([ok()]);
    await sendWithCredentialPool(input(pool, send));
    expect(send.keys).toEqual([pool.keys[1]]);
  });

  it('answers with the last failure once every allowed key failed', async () => {
    const pool = makePool({ keyCount: 5, maxAttempts: 3 });
    const send = scripted([status(401), status(401), status(401)]);
    const outcome = await sendWithCredentialPool(input(pool, send));

    expect(send.keys).toHaveLength(3);
    expect(outcome.served).toBe(false);
    expect(outcome.response?.status).toBe(401);
    expect(outcome.failure).toMatchObject({ kind: 'invalid', status: 401 });
    expect(outcome.attemptedKeys).toEqual(pool.keys.slice(0, 3));
    expect(outcome.targetRetryable).toBe(true);
  });

  it('does not rotate on an error that blames the request, nor penalise the key', async () => {
    const pool = makePool({ keyCount: 3 });
    const send = scripted([status(422, '{"error":"max_tokens is required"}')]);
    const outcome = await sendWithCredentialPool(input(pool, send));

    expect(send.keys).toHaveLength(1);
    expect(outcome.response?.status).toBe(422);
    expect(outcome.targetRetryable).toBe(false);
    expect(getCredential(pool.provider.id, pool.ids[0] as string)).toMatchObject({
      health: 'unknown',
      failureCount: 0,
    });
  });

  it('treats a 429 that talks about quota as an empty wallet', async () => {
    const pool = makePool({ keyCount: 2 });
    const send = scripted([status(429, '{"error":{"code":"insufficient_quota"}}'), ok()]);
    await sendWithCredentialPool(input(pool, send));
    expect(getCredential(pool.provider.id, pool.ids[0] as string)?.health).toBe('exhausted');
  });

  it('reports no usable credential when the pool is empty or fully disabled', async () => {
    const empty = makePool({ keyCount: 0, keys: [] });
    const outcome = await sendWithCredentialPool(input(empty, scripted([])));
    expect(outcome.failure).toMatchObject({ kind: 'no_credential', status: 503 });
    expect(outcome.upstreamCalls).toBe(0);
    expect(outcome.targetRetryable).toBe(true);
  });

  it('stops at once when the client has gone and books nothing', async () => {
    const pool = makePool({ keyCount: 3 });
    const controller = new AbortController();
    const send: PoolSend = async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    };
    const outcome = await sendWithCredentialPool(
      input(pool, send, { clientSignal: controller.signal }),
    );
    expect(outcome.aborted).toBe(true);
    expect(outcome.upstreamCalls).toBe(1);
    expect(getCredential(pool.provider.id, pool.ids[0] as string)?.failureCount).toBe(0);
  });
});

describe('sendWithCredentialPool: budget', () => {
  it('never spends more than the shared budget', async () => {
    const pool = makePool({ keyCount: 6, maxAttempts: 6 });
    const budget = { remaining: 2 };
    const send = scripted([status(500), status(500), status(500)]);
    await sendWithCredentialPool(input(pool, send, { budget }));
    expect(send.keys).toHaveLength(2);
    expect(budget.remaining).toBe(0);
  });

  it('keeps one call for each target that still has to be tried', async () => {
    const pool = makePool({ keyCount: 10, maxAttempts: 10 });
    const budget = { remaining: 8 };
    const send = scripted(Array.from({ length: 10 }, () => status(500)));
    await sendWithCredentialPool(input(pool, send, { budget, reserve: 2 }));
    expect(send.keys).toHaveLength(6);
    expect(budget.remaining).toBe(2);
  });

  it('still makes one call when the reserve would otherwise starve this target', async () => {
    const pool = makePool({ keyCount: 3 });
    const budget = { remaining: 2 };
    const send = scripted([status(500), status(500)]);
    await sendWithCredentialPool(input(pool, send, { budget, reserve: 5 }));
    expect(send.keys).toHaveLength(1);
  });
});

describe('sendWithCredentialPool: keys that cannot be used', () => {
  it('skips a key that cannot be decrypted without spending budget', async () => {
    const pool = makePool({ keyCount: 2 });
    execute("UPDATE provider_credentials SET key_enc = 'AAAA' WHERE id = ?", [pool.ids[0] as string]);
    const budget = { remaining: 8 };
    const send = scripted([ok()]);
    const outcome = await sendWithCredentialPool(input(pool, send, { budget }));

    expect(outcome.served).toBe(true);
    expect(send.keys).toEqual([pool.keys[1]]);
    expect(budget.remaining).toBe(7);
    expect(getCredential(pool.provider.id, pool.ids[0] as string)?.health).toBe('error');
  });

  it('skips a key that was deleted after the order was drawn', async () => {
    const pool = makePool({ keyCount: 2 });
    const send = scripted([ok()]);
    const racing: PoolSend = (apiKey, signal) => send(apiKey, signal);
    execute('DELETE FROM provider_credentials WHERE id = ?', [pool.ids[0] as string]);
    const outcome = await sendWithCredentialPool(input(pool, racing));
    expect(outcome.served).toBe(true);
    expect(send.keys).toEqual([pool.keys[1]]);
  });
});

describe('sendWithCredentialPool: what leaves the engine is clean', () => {
  it('rebuilds a small error body so the caller can still read it', async () => {
    const pool = makePool({ keyCount: 1 });
    const body = JSON.stringify({ error: { message: 'bad request' } });
    const outcome = await sendWithCredentialPool(
      input(pool, scripted([status(403, body, { 'content-type': 'application/json' })])),
    );
    expect(await outcome.response?.text()).toBe(body);
    expect(outcome.response?.headers.get('content-type')).toBe('application/json');
  });

  it('never hands on a truncated error body that could cut a key in half', async () => {
    const pool = makePool({ keyCount: 1 });
    const key = pool.keys[0] as string;
    const huge = `${'x'.repeat(300 * 1024)}${key}${'y'.repeat(100)}`;
    const outcome = await sendWithCredentialPool(input(pool, scripted([status(429, huge)])));

    expect(outcome.response?.status).toBe(429);
    expect(await outcome.response?.text()).toBe('');
    expect(JSON.stringify(outcome.failure)).not.toContain(key);
    const stored = getCredential(pool.provider.id, pool.ids[0] as string);
    expect(stored?.lastError).not.toContain(key);
    expect(stored?.lastError).not.toContain(key.slice(0, 12));
  });

  it('gives up on a body whose stream breaks, without forwarding the half it read', async () => {
    const pool = makePool({ keyCount: 1 });
    const key = pool.keys[0] as string;
    const broken = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`echo ${key.slice(0, 10)}`));
          controller.error(new Error('connection reset'));
        },
      }),
      { status: 400 },
    );
    const outcome = await sendWithCredentialPool(input(pool, scripted([broken])));
    expect(await outcome.response?.text()).toBe('');
  });

  it('scrubs the key an upstream echoes back from the recorded error', async () => {
    const pool = makePool({ keyCount: 2 });
    const echo = (key: string): Response => status(403, `invalid key ${key} rejected`);
    const outcome = await sendWithCredentialPool(
      input(pool, scripted([echo(pool.keys[0] as string), echo(pool.keys[1] as string)])),
    );
    pool.ids.forEach((id, index) => {
      const stored = getCredential(pool.provider.id, id as string);
      expect(stored?.lastError).toContain('[redacted]');
      expect(stored?.lastError).not.toContain(pool.keys[index] as string);
    });
    // The caller scrubs the body it forwards with every key that was tried.
    expect(outcome.attemptedKeys).toEqual(pool.keys);
  });
});

describe('sendWithCredentialPool: waiting for response headers', () => {
  it('moves on from a key that never answers, but lets the last attempt wait', async () => {
    process.env.RELAY_ATTEMPT_HEADERS_TIMEOUT_MS = '30';
    const pool = makePool({ keyCount: 2, maxAttempts: 2 });
    const send: PoolSend = (apiKey, context) => {
      if (apiKey === pool.keys[0]) {
        return new Promise<Response>((_, reject) => {
          context.extraSignal?.addEventListener('abort', () => reject(context.extraSignal?.reason), {
            once: true,
          });
        });
      }
      return new Promise<Response>((resolve) => setTimeout(() => resolve(ok()), 80));
    };
    const outcome = await sendWithCredentialPool(input(pool, send));
    expect(outcome.served).toBe(true);
    expect(outcome.upstreamCalls).toBe(2);
    expect(getCredential(pool.provider.id, pool.ids[0] as string)?.health).toBe('error');
  });

  it('does not cut a streaming body once its headers have arrived', async () => {
    process.env.RELAY_ATTEMPT_HEADERS_TIMEOUT_MS = '30';
    const pool = makePool({ keyCount: 2, maxAttempts: 2 });
    const slow = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode('late chunk'));
            controller.close();
          }, 120);
        },
      }),
      { status: 200 },
    );
    const outcome = await sendWithCredentialPool(input(pool, scripted([slow])));
    expect(outcome.served).toBe(true);
    expect(await outcome.response?.text()).toBe('late chunk');
  });
});

describe('sendWithCredentialPool: one request, one key per attempt', () => {
  it('never tries the same key twice in a request', async () => {
    const pool = makePool({ keys: poolKeys(2), maxAttempts: 10 });
    const send = scripted([status(500), status(500), status(500)]);
    await sendWithCredentialPool(input(pool, send));
    expect(new Set(send.keys).size).toBe(send.keys.length);
    expect(send.keys).toHaveLength(2);
  });
});
