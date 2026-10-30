import { beforeEach, describe, expect, it } from 'vitest';
import { bulkCredentialAction, getCredential } from '@/lib/provider-credentials';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from '../provider-credentials/fixtures';
import {
  clientRequest,
  errorResponse,
  jsonResponse,
  logRows,
  recordingFetch,
  sseResponse,
} from '../relay-routing/fixtures';

const BODY = { model: 'claude-3-haiku', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] };

function callWith(fetchImpl: ReturnType<typeof recordingFetch>, body: Record<string, unknown> = BODY) {
  return relay({
    protocol: 'anthropic',
    request: clientRequest('anthropic', body),
    body,
    fetchImpl,
  });
}

beforeEach(() => {
  prepareTestEnv();
});

describe('relay(): the plain path rotates through the provider pool', () => {
  it('retries a 429 on the next key inside one client request and logs the pool columns', async () => {
    const pool = makePool({ keyCount: 3, strategy: 'failover' });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'slow down' } }, 429),
      jsonResponse({ id: 'msg_1', model: 'claude-3-haiku', usage: { input_tokens: 3 } }),
    ]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(200);
    expect(upstream.calls.map((call) => call.headers.get('x-api-key'))).toEqual([
      pool.keys[0],
      pool.keys[1],
    ]);
    const rows = logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 200,
      credential_id: pool.ids[1],
      credential_attempts: 2,
      attempts: 1,
      upstream: pool.provider.name,
    });
    expect(getCredential(pool.provider.id, pool.ids[0] as string)).toMatchObject({
      health: 'rate_limited',
      availability: 'cooling',
    });
  });

  it('answers the last upstream error, scrubbed of every key it tried', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const echo = (key: string): Response =>
      errorResponse({ error: { message: `invalid x-api-key ${key}` } }, 401);
    const upstream = recordingFetch([echo(pool.keys[0] as string), echo(pool.keys[1] as string)]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(401);
    const text = await result.response.text();
    for (const key of pool.keys) expect(text).not.toContain(key);
    expect(text).toContain('[redacted]');
    expect(JSON.stringify(logRows())).not.toContain(pool.keys[0]);
    expect(logRows()[0]).toMatchObject({ status: 401, credential_attempts: 2 });
  });

  it('never forwards an oversize error body, which could hold a cut key', async () => {
    const pool = makePool({ keyCount: 1 });
    const key = pool.keys[0] as string;
    const upstream = recordingFetch([
      new Response(`${'x'.repeat(300 * 1024)}${key}`, {
        status: 429,
        headers: { 'content-type': 'text/plain' },
      }),
    ]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(429);
    const text = await result.response.text();
    expect(text).toContain('upstream responded 429');
    expect(text).not.toContain(key.slice(0, 16));
    expect(JSON.stringify(logRows())).not.toContain(key.slice(0, 16));
  });

  it('streams a successful answer from the key that was finally accepted', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'overloaded' } }, 503),
      sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":4}}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    ]);

    const result = await callWith(upstream, { ...BODY, stream: true });

    expect(result.response.status).toBe(200);
    expect(await result.response.text()).toContain('message_start');
    expect(upstream.calls[1]?.headers.get('x-api-key')).toBe(pool.keys[1]);
    expect(logRows()[0]).toMatchObject({ credential_id: pool.ids[1], credential_attempts: 2 });
  });

  it('does not touch another key for a request the upstream rejects as malformed', async () => {
    const pool = makePool({ keyCount: 2 });
    const upstream = recordingFetch([errorResponse({ error: { message: 'bad body' } }, 422)]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(422);
    expect(upstream.calls).toHaveLength(1);
    expect(getCredential(pool.provider.id, pool.ids[0] as string)?.failureCount).toBe(0);
  });

  it('skips a provider with no enabled key and answers 503 when none can serve', async () => {
    const pool = makePool({ keyCount: 2 });
    bulkCredentialAction(pool.provider.id, 'disable', pool.ids);
    const upstream = recordingFetch([]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(503);
    expect(await result.response.text()).toContain('no enabled anthropic provider is configured');
    expect(upstream.calls).toHaveLength(0);
  });

  it('keeps a single-key provider byte-for-byte as before', async () => {
    const pool = makePool({ keyCount: 1 });
    const payload = JSON.stringify({ id: 'msg_x', model: 'claude-3-haiku', content: [] });
    const upstream = recordingFetch([
      new Response(payload, { status: 200, headers: { 'content-type': 'application/json' } }),
    ]);

    const result = await callWith(upstream);

    expect(await result.response.text()).toBe(payload);
    expect(upstream.calls).toHaveLength(1);
    expect(logRows()[0]).toMatchObject({ credential_id: pool.ids[0], credential_attempts: 1 });
  });

  it('reports a transport failure of the only key as a gateway error', async () => {
    makePool({ keyCount: 1 });
    const upstream = recordingFetch([new TypeError('socket hang up')]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(502);
    expect(logRows()[0]).toMatchObject({ status: 502, credential_attempts: 1 });
  });
});
