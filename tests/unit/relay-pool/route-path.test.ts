import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { selectRouteTargets } from '@/lib/model-routes';
import { bulkCredentialAction } from '@/lib/provider-credentials';
import { relay } from '@/lib/proxy';
import { prepareTestEnv } from '../test-helpers';
import { makePool, poolKeys } from '../provider-credentials/fixtures';
import {
  clientRequest,
  errorResponse,
  jsonResponse,
  logRows,
  makeRoute,
  recordingFetch,
  target,
} from '../relay-routing/fixtures';

const BODY = { model: 'pool-model', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] };

function callRoute(fetchImpl: ReturnType<typeof recordingFetch>) {
  return relay({
    protocol: 'anthropic',
    request: clientRequest('anthropic', BODY),
    body: BODY,
    fetchImpl,
  });
}

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  delete process.env.RELAY_MAX_UPSTREAM_ATTEMPTS;
});

describe('relay(): routes x credential pools', () => {
  it('moves to the next target when every key of the first provider was refused', async () => {
    const first = makePool({ keyCount: 2, name: 'first', baseUrl: 'https://first.test' });
    const second = makePool({
      keyCount: 1,
      name: 'second',
      baseUrl: 'https://second.test',
      keys: poolKeys(1, 'sk-second'),
    });
    makeRoute({
      publicModelId: 'pool-model',
      maxAttempts: 2,
      targets: [target(first.provider, 'up-a'), target(second.provider, 'up-b')],
    });
    const upstream = recordingFetch([
      errorResponse({ error: { message: 'bad key' } }, 401),
      errorResponse({ error: { message: 'bad key' } }, 401),
      jsonResponse({ id: 'm', model: 'up-b' }),
    ]);

    const result = await callRoute(upstream);

    expect(result.response.status).toBe(200);
    expect(upstream.calls.map((call) => new URL(call.url).host)).toEqual([
      'first.test',
      'first.test',
      'second.test',
    ]);
    expect(logRows()[0]).toMatchObject({
      attempts: 2,
      credential_attempts: 3,
      credential_id: second.ids[0],
      upstream: 'second',
    });
  });

  it('still answers 401, scrubbed, when the only target has no working key', async () => {
    const only = makePool({ keyCount: 2 });
    makeRoute({ publicModelId: 'pool-model', targets: [target(only.provider, 'up-a')] });
    const echo = (key: string): Response =>
      errorResponse({ error: { message: `invalid ${key}` } }, 401);
    const upstream = recordingFetch([echo(only.keys[0] as string), echo(only.keys[1] as string)]);

    const result = await callRoute(upstream);

    expect(result.response.status).toBe(401);
    const text = await result.response.text();
    for (const key of only.keys) expect(text).not.toContain(key);
    expect(logRows()[0]).toMatchObject({ attempts: 1, credential_attempts: 2 });
  });

  it('does not let the first target spend the whole budget', async () => {
    process.env.RELAY_MAX_UPSTREAM_ATTEMPTS = '8';
    const first = makePool({ keyCount: 10, maxAttempts: 10, name: 'first', baseUrl: 'https://first.test' });
    const second = makePool({
      keyCount: 1,
      name: 'second',
      baseUrl: 'https://second.test',
      keys: poolKeys(1, 'sk-second'),
    });
    makeRoute({
      publicModelId: 'pool-model',
      maxAttempts: 2,
      targets: [target(first.provider, 'up-a'), target(second.provider, 'up-b')],
    });
    const upstream = recordingFetch([
      ...Array.from({ length: 7 }, () => errorResponse({ error: { message: 'overloaded' } }, 503)),
      jsonResponse({ id: 'm', model: 'up-b' }),
    ]);

    const result = await callRoute(upstream);

    expect(result.response.status).toBe(200);
    expect(upstream.calls).toHaveLength(8);
    expect(new URL(upstream.calls[7]?.url as string).host).toBe('second.test');
  });

  it('does not fail over on a request error, whatever the pool size', async () => {
    const first = makePool({ keyCount: 3, name: 'first', baseUrl: 'https://first.test' });
    const second = makePool({
      keyCount: 1,
      name: 'second',
      baseUrl: 'https://second.test',
      keys: poolKeys(1, 'sk-second'),
    });
    makeRoute({
      publicModelId: 'pool-model',
      maxAttempts: 2,
      targets: [target(first.provider, 'up-a'), target(second.provider, 'up-b')],
    });
    const upstream = recordingFetch([errorResponse({ error: { message: 'bad body' } }, 422)]);

    const result = await callRoute(upstream);

    expect(result.response.status).toBe(422);
    expect(upstream.calls).toHaveLength(1);
  });

  it('explains why a keyless provider is left out of the pool preview', () => {
    const keyed = makePool({ keyCount: 1, name: 'keyed', baseUrl: 'https://keyed.test' });
    const bare = makePool({
      keyCount: 1,
      name: 'bare',
      baseUrl: 'https://bare.test',
      keys: poolKeys(1, 'sk-bare'),
    });
    const route = makeRoute({
      publicModelId: 'pool-model',
      targets: [target(keyed.provider, 'up-a'), target(bare.provider, 'up-b')],
    });
    bulkCredentialAction(bare.provider.id, 'disable', bare.ids);

    const selection = selectRouteTargets(route, 'anthropic', { advanceCursor: false });

    expect(selection.candidates.map((entry) => entry.providerName)).toEqual(['keyed']);
    expect(selection.excluded).toEqual([
      expect.objectContaining({ providerName: 'bare', reason: 'no_credential' }),
    ]);
  });
});
