import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as usageRoute from '@/app/api/me/usage/route';
import { createApiKeyForActor, revokeApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { computeStats } from '@/lib/stats';
import type { StatsPayload, UserPublic } from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ME-API `GET /api/me/usage`.
 *
 * Every case drives the real route handler against a `:memory:` database, so what is
 * pinned here is the shipped behaviour: the 401 for a guest, the caller-only scope of
 * the aggregate, the range fallback and - crucially - that the *unscoped* library call
 * (the one `GET /api/admin/stats` and the pre-existing suite make) still returns the
 * instance-wide numbers.
 */

const BASE = 'http://localhost';
const NOW_MARK = 1_760_000_000_000;

interface ApiKeyFixture {
  id: string;
  key: string;
}

/** Mint a key owned by `user` (the shape `POST /api/me/keys` produces). */
function ownedKey(user: UserPublic, name: string): ApiKeyFixture {
  const created = createApiKeyForActor(name, { userId: user.id, role: 'member' }, newId());
  return { id: created.public.id, key: created.key };
}

/** One relay row, relative to the test's own "now" so it lands inside every range. */
function relayRow(
  apiKeyId: string | null,
  overrides: Partial<Parameters<typeof insertRequestLog>[0]> = {},
): string {
  return insertRequestLog({
    protocol: 'anthropic',
    path: '/v1/messages',
    model: 'claude-3',
    upstream: 'anthropic-main',
    status: 200,
    latencyMs: 10,
    inputTokens: 1,
    outputTokens: 2,
    apiKeyId,
    stream: false,
    createdAt: Date.now() - 1_000,
    ...overrides,
  });
}

/** `GET /api/me/usage` through the handler, as whoever the headers belong to. */
async function usage(query: string, headers: Record<string, string> = {}): Promise<Response> {
  return usageRoute.GET(jsonRequest(`${BASE}/api/me/usage${query}`, { method: 'GET', headers }));
}

async function usagePayload(
  query: string,
  headers: Record<string, string>,
): Promise<StatsPayload> {
  const response = await usage(query, headers);
  expect(response.status).toBe(200);
  return (await readJson<{ data: StatsPayload }>(response)).data;
}

describe('C-ME-API GET /api/me/usage', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('answers a guest with the shared 401 envelope and no data', async () => {
    const response = await usage('?range=24h');
    expect(response.status).toBe(401);
    const payload = await readJson<{ error: { message: string }; data?: unknown }>(response);
    expect(payload.error.message).toBe('unauthorized');
    expect(payload.data).toBeUndefined();
  });

  it('counts the Studio calls of a member who owns no key, and no one elses', async () => {
    const alice = createMemberUser('usage-studio-alice');
    const bob = createMemberUser('usage-studio-bob');
    // A Studio call carries the console session: the row has a user and no key.
    const studioRow = (userId: string): string =>
      relayRow(null, {
        protocol: 'media',
        path: '/api/v1/media/images/generations',
        model: null,
        capability: 'ai_image',
        userId,
      });
    studioRow(alice.id);
    studioRow(alice.id);
    studioRow(bob.id);

    const aliceStats = await usagePayload('?range=24h', sessionHeadersFor(alice.id));

    expect(aliceStats.totals.requests).toBe(2);
    expect(aliceStats.byCapability).toEqual([
      expect.objectContaining({ capability: 'ai_image', requests: 2 }),
    ]);
    expect(aliceStats.byKey).toEqual([]);
  });

  it('scopes the aggregate to the caller keys, revoked ones included', async () => {
    const alice = createMemberUser('usage-alice');
    const bob = createMemberUser('usage-bob');
    const aliceLive = ownedKey(alice, 'alice-live');
    const aliceRevoked = ownedKey(alice, 'alice-revoked');
    const bobKey = ownedKey(bob, 'bob-live');
    // A revoked key keeps its history: the account still owns those rows.
    expect(revokeApiKeyForActor(aliceRevoked.id, { userId: alice.id, role: 'member' })).toBe(true);

    relayRow(aliceLive.id, { model: 'claude-3', status: 200, inputTokens: 10, outputTokens: 20 });
    relayRow(aliceRevoked.id, { model: 'gpt-4o', status: 500, inputTokens: 5, outputTokens: 6 });
    relayRow(bobKey.id, { model: 'bob-only-model', inputTokens: 900, outputTokens: 900 });
    relayRow(bobKey.id, { model: 'bob-only-model', inputTokens: 900, outputTokens: 900 });
    // A system-level key belongs to nobody and must not be attributed to a member.
    relayRow(null, { model: 'system-only-model' });

    const aliceStats = await usagePayload('?range=24h', sessionHeadersFor(alice.id));
    expect(aliceStats.range).toBe('24h');
    expect(aliceStats.totals.requests).toBe(2);
    expect(aliceStats.totals.inputTokens).toBe(15);
    expect(aliceStats.totals.outputTokens).toBe(26);
    expect(aliceStats.totals.errorRate).toBe(0.5);
    expect(aliceStats.byModel.map((entry) => entry.model).sort()).toEqual(['claude-3', 'gpt-4o']);
    expect(aliceStats.byKey.map((entry) => entry.apiKeyId).sort()).toEqual(
      [aliceLive.id, aliceRevoked.id].sort(),
    );
    expect(aliceStats.series.reduce((sum, point) => sum + point.requests, 0)).toBe(2);

    const bobStats = await usagePayload('?range=24h', sessionHeadersFor(bob.id));
    expect(bobStats.totals.requests).toBe(2);
    expect(bobStats.byModel.map((entry) => entry.model)).toEqual(['bob-only-model']);
    expect(bobStats.byKey.map((entry) => entry.apiKeyId)).toEqual([bobKey.id]);
    // Bob's numbers never show up in Alice's payload and vice versa.
    expect(JSON.stringify(aliceStats)).not.toContain(bobKey.id);
    expect(JSON.stringify(aliceStats)).not.toContain('bob-only-model');
    expect(JSON.stringify(bobStats)).not.toContain(aliceLive.id);
  });

  it('scopes an administrator to the keys it owns as well', async () => {
    const bob = createMemberUser('usage-bob-admin');
    const bobKey = ownedKey(bob, 'bob-shared');
    relayRow(bobKey.id, { model: 'claude-3' });

    const stats = await usagePayload('?range=7d', adminHeaders());
    // The bootstrap admin owns no key: zeros, not the instance-wide rollup.
    expect(stats.totals.requests).toBe(0);
    expect(stats.byKey).toEqual([]);
    expect(stats.byModel).toEqual([]);
    expect(stats.series).toHaveLength(7);
    expect(JSON.stringify(stats)).not.toContain(bobKey.id);
  });

  it('returns zeros - not every account rows - for a member that owns no key', async () => {
    const carol = createMemberUser('usage-carol');
    const dave = createMemberUser('usage-dave');
    const daveKey = ownedKey(dave, 'dave-key');
    relayRow(daveKey.id, { model: 'dave-model' });

    const stats = await usagePayload('', sessionHeadersFor(carol.id));
    expect(stats.totals).toEqual({
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      errorRate: 0,
      avgLatencyMs: 0,
    });
    expect(stats.byKey).toEqual([]);
    expect(stats.byModel).toEqual([]);
    expect(stats.series.every((point) => point.requests === 0)).toBe(true);
  });

  it('falls back to 7d for a missing or unknown range, honours the three known ones', async () => {
    const erin = createMemberUser('usage-erin');
    const erinKey = ownedKey(erin, 'erin-key');
    relayRow(erinKey.id, { model: 'claude-3' });
    const headers = sessionHeadersFor(erin.id);

    const byDefault = await usagePayload('', headers);
    expect(byDefault.range).toBe('7d');
    expect(byDefault.series).toHaveLength(7);

    const stale = await usagePayload('?range=1y', headers);
    expect(stale.range).toBe('7d');
    expect(stale.series).toHaveLength(7);

    const blank = await usagePayload('?range=', headers);
    expect(blank.range).toBe('7d');

    const day = await usagePayload('?range=24h', headers);
    expect(day.range).toBe('24h');
    expect(day.series).toHaveLength(24);

    const month = await usagePayload('?range=30d', headers);
    expect(month.range).toBe('30d');
    expect(month.series).toHaveLength(30);

    // Every range counts the same single row: the range changes the window, not the scope.
    for (const payload of [byDefault, stale, day, month]) {
      expect(payload.totals.requests).toBe(1);
    }
  });

  it('keeps the pre-scope computeStats contract for callers that pass no scope', () => {
    const frank = createMemberUser('usage-frank');
    const frankKey = ownedKey(frank, 'frank-key');
    relayRow(frankKey.id, { createdAt: NOW_MARK - 1_000, model: 'claude-3' });
    relayRow(null, { createdAt: NOW_MARK - 2_000, model: 'system-model' });

    const legacy = computeStats('7d', NOW_MARK);
    // An explicitly empty option object is the same thing as the legacy call.
    expect(computeStats('7d', NOW_MARK, {})).toEqual(legacy);
    // And an absent scope means "no filter", not "no rows".
    expect(computeStats('7d', NOW_MARK, { apiKeyIds: undefined })).toEqual(legacy);
    expect(computeStats('7d', NOW_MARK, { apiKeyIds: null })).toEqual(legacy);

    expect(legacy.totals.requests).toBe(2);
    expect(legacy.byModel.map((entry) => entry.model).sort()).toEqual(['claude-3', 'system-model']);

    const scoped = computeStats('7d', NOW_MARK, { apiKeyIds: [frankKey.id] });
    expect(scoped.totals.requests).toBe(1);
    expect(scoped.byModel.map((entry) => entry.model)).toEqual(['claude-3']);
    expect(scoped.series).toHaveLength(legacy.series.length);

    // An empty scope is a real filter: nothing matches, the window shape stays dense.
    const empty = computeStats('7d', NOW_MARK, { apiKeyIds: [] });
    expect(empty.totals.requests).toBe(0);
    expect(empty.byKey).toEqual([]);
    expect(empty.series).toHaveLength(7);
  });
});
