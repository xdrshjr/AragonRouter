import { beforeEach, describe, expect, it } from 'vitest';
import { queryAll, queryOne } from '@/lib/db';
import {
  classifyCredentialStatus,
  isModelAccessProblem,
  needsBodySniff,
  probeCredential,
} from '@/lib/provider-credentials';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import { clientRequest, errorResponse, jsonResponse, logRows, recordingFetch } from '../relay-routing/fixtures';
import { MODEL_ERROR_SAMPLES } from './fixtures/upstream-model-errors';
import { makePool } from './fixtures';

const BODY = { model: 'claude-opus', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] };
const DENIED = {
  error: { type: 'permission_error', message: 'Your API key does not have permission to use the specified model' },
};

beforeEach(() => {
  prepareTestEnv();
});

function callWith(fetchImpl: ReturnType<typeof recordingFetch>) {
  return relay({
    protocol: 'anthropic',
    request: clientRequest('anthropic', BODY),
    body: BODY,
    fetchImpl,
  });
}

const credentialRows = (): unknown[] =>
  queryAll('SELECT * FROM provider_credentials ORDER BY position ASC, id ASC');
const eventCount = (): number =>
  Number(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM credential_events')?.n);

const eventsFor = (credentialId: string): number =>
  Number(
    queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM credential_events WHERE credential_id = ?', [
      credentialId,
    ])?.n,
  );

describe('classifyCredentialStatus: model access', () => {
  it.each(MODEL_ERROR_SAMPLES)('$name -> $expected [$evidence]', (sample) => {
    expect(
      classifyCredentialStatus({ status: sample.status, bodyText: sample.body }).kind,
    ).toBe(sample.expected);
  });

  it('keeps the other statuses exactly as before', () => {
    const kinds = [400, 401, 402, 408, 422, 429, 500, 503].map(
      (status) => classifyCredentialStatus({ status, bodyText: 'x' }).kind,
    );
    expect(kinds).toEqual(['request', 'invalid', 'exhausted', 'error', 'request', 'rate_limited', 'error', 'error']);
  });

  it('only calls 403 and 404 model problems', () => {
    expect(isModelAccessProblem(400, 'model_not_found')).toBe(false);
    expect(isModelAccessProblem(500, 'model_not_found')).toBe(false);
    expect(isModelAccessProblem(404, 'model_not_found')).toBe(true);
  });

  it('reads a 404 body only when it is JSON', () => {
    expect(needsBodySniff(403)).toBe(true);
    expect(needsBodySniff(404)).toBe(false);
    expect(needsBodySniff(404, 'text/html')).toBe(false);
    expect(needsBodySniff(404, 'application/json; charset=utf-8')).toBe(true);
    expect(needsBodySniff(500, 'application/json')).toBe(false);
  });
});

describe('pool rotation on model_denied', () => {
  it('serves from the next key and leaves the denied key untouched', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const before = credentialRows();
    const eventsBefore = eventCount();
    const eventsOfA = eventsFor(pool.ids[0] as string);
    const upstream = recordingFetch([
      errorResponse(DENIED, 403),
      jsonResponse({ id: 'msg_1', model: 'claude-opus', usage: { input_tokens: 1 } }),
    ]);

    const result = await callWith(upstream);

    expect(result.response.status).toBe(200);
    expect(upstream.calls.map((call) => call.headers.get('x-api-key'))).toEqual(pool.keys);
    const after = credentialRows() as Array<Record<string, unknown>>;
    // Only the key that served moves; the denied key's whole row is byte-identical.
    expect(after[0]).toEqual((before as Array<Record<string, unknown>>)[0]);
    expect(after[1]).not.toEqual((before as Array<Record<string, unknown>>)[1]);
    // The one new event is B's unknown -> ok; the denied key A gets none at all.
    expect(eventCount()).toBe(eventsBefore + 1);
    expect(eventsFor(pool.ids[0] as string)).toBe(eventsOfA);
    expect(logRows()[0]).toMatchObject({ status: 200, credential_attempts: 2 });
  });

  it('hands the last permission error to the client, scrubbed of every key tried', async () => {
    const pool = makePool({ keyCount: 2, strategy: 'failover' });
    const echo = (key: string): Response =>
      errorResponse({ error: { message: `does not have permission to use the specified model ${key}` } }, 403);
    const upstream = recordingFetch([echo(pool.keys[0] as string), echo(pool.keys[1] as string)]);
    const before = credentialRows();
    const eventsBefore = eventCount();

    const result = await callWith(upstream);

    expect(result.response.status).toBe(403);
    const text = await result.response.text();
    for (const key of pool.keys) expect(text).not.toContain(key);
    expect(text).toContain('permission');
    expect(credentialRows()).toEqual(before);
    expect(eventCount()).toBe(eventsBefore);
    expect(logRows()[0]).toMatchObject({ status: 403, credential_attempts: 2 });
  });

  it('falls back to an empty body when the denial body is too large to scrub safely', async () => {
    const pool = makePool({ keyCount: 1 });
    const key = pool.keys[0] as string;
    const upstream = recordingFetch([
      new Response(`${'x'.repeat(300 * 1024)}model_not_found${key}`, {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    ]);

    const result = await callWith(upstream);

    const text = await result.response.text();
    expect(text).not.toContain(key);
  });

  it('still penalises a genuinely revoked key (403 without model wording)', async () => {
    makePool({ keyCount: 2, strategy: 'failover' });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'invalid x-api-key' } }, 403),
      jsonResponse({ id: 'msg_1', model: 'claude-opus', usage: { input_tokens: 1 } }),
    ]);

    await callWith(upstream);

    const first = queryOne<{ health: string }>(
      'SELECT health FROM provider_credentials ORDER BY position ASC LIMIT 1',
    );
    expect(first?.health).toBe('invalid');
  });
});

describe('probe mapping', () => {
  it('treats a model_denied answer to /v1/models as inconclusive', async () => {
    const pool = makePool({ keyCount: 1 });
    const result = await probeCredential(pool.provider.id, pool.ids[0] as string, {
      fetchImpl: async () => errorResponse(DENIED, 403),
      inference: false,
    });
    expect(result.inconclusive).toBe(true);
    const row = queryOne<{ health: string }>('SELECT health FROM provider_credentials');
    expect(row?.health).toBe('unknown');
  });
});
