import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as adminLogsRoute from '@/app/api/admin/logs/route';
import * as adminStatsRoute from '@/app/api/admin/stats/route';
import * as adminUserRoute from '@/app/api/admin/users/[id]/route';
import * as logsRoute from '@/app/api/me/logs/route';
import * as modelsRoute from '@/app/api/me/models/route';
import * as sessionIdRoute from '@/app/api/me/sessions/[id]/route';
import * as sessionsRoute from '@/app/api/me/sessions/route';
import * as usageRoute from '@/app/api/me/usage/route';
import { createApiKeyForActor, revokeApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import {
  isModelAllowedForTier,
  modelsForTier,
  setModelEnabled,
  setTierGrant,
  upsertModel,
} from '@/lib/model-catalog';
import { SESSION_COOKIE, createSession, getSessionById } from '@/lib/sessions';
import type {
  MyModelPublic,
  RequestLogPublic,
  StatsPayload,
  UserDetailPublic,
  UserPublic,
  UserSessionPublic,
  UserTier,
} from '@/lib/types';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ME-API - cross-module boundary suite for the member self-service surface.
 *
 * The per-endpoint suites (`usage|logs|models|sessions.test.ts`) pin each handler on its
 * own. This file pins the *seams* between the packages the work package touches, because
 * those are the places where a self-service scope can silently stop matching what the
 * rest of the system does:
 *
 *  1. `/api/me/usage` (stats aggregate) vs `/api/me/logs` (row listing) - one account must
 *     see the same traffic on both surfaces, revoked keys included;
 *  2. `/api/me/models` vs the tier gate `model-catalog` applies to the relay - the console
 *     must never advertise a model the gateway would answer with a 403;
 *  3. `DELETE /api/me/sessions/[id]` vs the administrator's device view - a device signed
 *     out by its owner must disappear from `GET /api/admin/users/[id]` in the same breath;
 *  4. the scoped readers vs the instance-wide admin endpoints - the owner scope is an
 *     option, so `/api/admin/{stats,logs}` must keep returning every account's rows;
 *  5. guest 401 + hostile identifiers across all five endpoints, and a leak sweep over
 *     every response body.
 */

const BASE = 'http://localhost';

interface ApiKeyFixture {
  id: string;
  key: string;
}

function ownedKey(user: UserPublic, name: string): ApiKeyFixture {
  const created = createApiKeyForActor(name, { userId: user.id, role: 'member' }, newId());
  return { id: created.public.id, key: created.key };
}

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

function deviceFor(user: UserPublic, userAgent: string): { id: string; headers: Record<string, string> } {
  const session = createSession(user.id, { userAgent });
  return { id: session.sessionId, headers: { cookie: `${SESSION_COOKIE}=${session.token}` } };
}

async function getUsage(headers: Record<string, string>, query = ''): Promise<StatsPayload> {
  const response = await usageRoute.GET(
    jsonRequest(`${BASE}/api/me/usage${query}`, { method: 'GET', headers }),
  );
  expect(response.status).toBe(200);
  return (await readJson<{ data: StatsPayload }>(response)).data;
}

async function getLogsPage(
  headers: Record<string, string>,
  query: string,
): Promise<{ data: RequestLogPublic[]; nextCursor: string | null }> {
  const response = await logsRoute.GET(
    jsonRequest(`${BASE}/api/me/logs${query}`, { method: 'GET', headers }),
  );
  expect(response.status, query).toBe(200);
  const payload = await readJson<{ data: RequestLogPublic[]; nextCursor?: string | null }>(response);
  return { data: payload.data, nextCursor: payload.nextCursor ?? null };
}

async function getModelIds(headers: Record<string, string>): Promise<string[]> {
  const response = await modelsRoute.GET(jsonRequest(`${BASE}/api/me/models`, { method: 'GET', headers }));
  expect(response.status).toBe(200);
  return (await readJson<{ data: MyModelPublic[] }>(response)).data.map((entry) => entry.modelId);
}

async function getSessions(headers: Record<string, string>): Promise<UserSessionPublic[]> {
  const response = await sessionsRoute.GET(
    jsonRequest(`${BASE}/api/me/sessions`, { method: 'GET', headers }),
  );
  expect(response.status).toBe(200);
  return (await readJson<{ data: UserSessionPublic[] }>(response)).data;
}

async function deleteSession(id: string, headers: Record<string, string>): Promise<Response> {
  return sessionIdRoute.DELETE(
    jsonRequest(`${BASE}/api/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE', headers }),
    routeContext({ id }),
  );
}

describe('C-ME-API boundary: usage aggregate vs log rows', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('reports on the same traffic whether the account reads the aggregate or the rows', async () => {
    const alice = createMemberUser('boundary-usage-alice');
    const bob = createMemberUser('boundary-usage-bob');
    const aliceLive = ownedKey(alice, 'alice-live');
    const aliceRevoked = ownedKey(alice, 'alice-revoked');
    const bobKey = ownedKey(bob, 'bob-key');
    expect(revokeApiKeyForActor(aliceRevoked.id, { userId: alice.id, role: 'member' })).toBe(true);

    const aliceRows = [
      relayRow(aliceLive.id, { model: 'claude-3', status: 200, inputTokens: 7, outputTokens: 11 }),
      relayRow(aliceLive.id, { model: 'gpt-4o', status: 500, inputTokens: 3, outputTokens: 5 }),
      // History of a revoked key still belongs to Alice on both surfaces.
      relayRow(aliceRevoked.id, { model: 'claude-3', status: 200, inputTokens: 2, outputTokens: 4 }),
    ].sort();
    const bobRow = relayRow(bobKey.id, { model: 'bob-model', inputTokens: 1_000, outputTokens: 1_000 });

    const headers = sessionHeadersFor(alice.id);
    const stats = await getUsage(headers, '?range=24h');

    // Walk the whole listing page by page, the way the console does.
    const walked: RequestLogPublic[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const result = await getLogsPage(headers, query);
      walked.push(...result.data);
      cursor = result.nextCursor;
      if (!cursor) break;
    }

    expect(walked.map((row) => row.id).sort()).toEqual(aliceRows);
    // Both surfaces agree on the totals: the aggregate is the listing, summed.
    expect(stats.totals.requests).toBe(walked.length);
    expect(stats.totals.inputTokens).toBe(
      walked.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0),
    );
    expect(stats.totals.outputTokens).toBe(
      walked.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0),
    );
    expect(stats.totals.errorRate).toBeCloseTo(1 / 3, 3);
    expect(walked.filter((row) => row.status >= 400)).toHaveLength(1);
    expect(stats.byModel.map((entry) => entry.model).sort()).toEqual(['claude-3', 'gpt-4o']);
    expect(stats.byKey.reduce((sum, entry) => sum + entry.requests, 0)).toBe(walked.length);

    // Neither surface ever shows Bob's row to Alice.
    const serialized = JSON.stringify({ stats, walked });
    expect(serialized).not.toContain(bobRow);
    expect(serialized).not.toContain(bobKey.id);
    expect(serialized).not.toContain('bob-model');
  });

  it('filters the listing without changing the account scope', async () => {
    const carol = createMemberUser('boundary-logs-carol');
    const dave = createMemberUser('boundary-logs-dave');
    const carolKey = ownedKey(carol, 'carol-key');
    const daveKey = ownedKey(dave, 'dave-key');
    const carolFailure = relayRow(carolKey.id, { status: 503, model: 'claude-3' });
    relayRow(carolKey.id, { status: 200, model: 'claude-3' });
    relayRow(daveKey.id, { status: 503, model: 'claude-3' });

    const filtered = await getLogsPage(sessionHeadersFor(carol.id), '?status=503');
    expect(filtered.data.map((row) => row.id)).toEqual([carolFailure]);
    expect(filtered.nextCursor).toBeNull();
    // The same filter as an administrator is instance-wide: the scope is an option.
    const adminResponse = await adminLogsRoute.GET(
      jsonRequest(`${BASE}/api/admin/logs?status=503`, { method: 'GET', headers: adminHeaders() }),
    );
    expect(adminResponse.status).toBe(200);
    const adminPage = await readJson<{ data: RequestLogPublic[] }>(adminResponse);
    expect(adminPage.data).toHaveLength(2);
  });
});

describe('C-ME-API boundary: /api/me/models vs the relay tier gate', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('advertises exactly the models the gateway would let that tier call', async () => {
    upsertModel({ modelId: 'alpha-open', provider: 'anthropic' });
    upsertModel({ modelId: 'beta-standard', provider: 'openai' });
    upsertModel({ modelId: 'delta-premium', provider: 'openai' });
    const disabled = upsertModel({ modelId: 'gamma-disabled', provider: 'anthropic' });
    setTierGrant('beta-standard', 'basic', false);
    setTierGrant('delta-premium', 'basic', false);
    setTierGrant('delta-premium', 'standard', false);
    setModelEnabled(disabled.id, false);

    for (const tier of ['basic', 'standard', 'premium'] as UserTier[]) {
      const member = createMemberUser(`boundary-models-${tier}`, { tier });
      const advertised = await getModelIds(sessionHeadersFor(member.id));

      // Same source of truth the relay consults before it talks to an upstream.
      const allowedByGate = modelsForTier(tier)
        .map((model) => model.modelId)
        .sort();
      expect(advertised, tier).toEqual(allowedByGate);
      for (const modelId of advertised) {
        expect(isModelAllowedForTier(tier, modelId), `${tier}/${modelId}`).toBe(true);
      }
      // And a model the gate refuses is never advertised.
      if (tier !== 'premium') expect(advertised).not.toContain('delta-premium');
      if (tier === 'basic') expect(advertised).not.toContain('beta-standard');
      expect(advertised).not.toContain('gamma-disabled');
    }
  });
});

describe('C-ME-API boundary: owner sign-out vs the administrator device view', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('removes a device from both the member list and the admin account detail', async () => {
    const erin = createMemberUser('boundary-sessions-erin');
    const laptop = deviceFor(erin, 'erin-laptop');
    const phone = deviceFor(erin, 'erin-phone');
    const headers = adminHeaders();

    const before = await getSessions(laptop.headers);
    expect(before.map((entry) => entry.id).sort()).toEqual([laptop.id, phone.id].sort());

    expect((await deleteSession(phone.id, laptop.headers)).status).toBe(200);

    const afterMember = await getSessions(laptop.headers);
    expect(afterMember.map((entry) => entry.id)).toEqual([laptop.id]);

    const detailResponse = await adminUserRoute.GET(
      jsonRequest(`${BASE}/api/admin/users/${erin.id}`, { method: 'GET', headers }),
      routeContext({ id: erin.id }),
    );
    expect(detailResponse.status).toBe(200);
    const detail = await readJson<{ data: UserDetailPublic }>(detailResponse);
    expect(detail.data.sessions.map((entry) => entry.id)).toEqual([laptop.id]);
    // The admin session that made the call is not "current" on somebody else's row.
    expect(detail.data.sessions.every((entry) => entry.current === false)).toBe(true);
  });

  it('stays idempotent and race free when the same device is signed out concurrently', async () => {
    const frank = createMemberUser('boundary-sessions-frank');
    const laptop = deviceFor(frank, 'frank-laptop');
    const phone = deviceFor(frank, 'frank-phone');

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => deleteSession(phone.id, laptop.headers)),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    for (const response of responses) {
      expect(await readJson<{ data: { ok: true } }>(response)).toEqual({ data: { ok: true } });
    }

    const revokedAt = getSessionById(phone.id)?.revoked_at;
    expect(revokedAt ?? null).not.toBeNull();
    // A late duplicate must not rewrite the timestamp either.
    expect((await deleteSession(phone.id, laptop.headers)).status).toBe(200);
    expect(getSessionById(phone.id)?.revoked_at).toBe(revokedAt);
    expect((await getSessions(laptop.headers)).map((entry) => entry.id)).toEqual([laptop.id]);
  });
});

describe('C-ME-API boundary: owner scope vs the instance-wide admin readers', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('keeps /api/admin/stats instance-wide while /api/me/usage stays scoped', async () => {
    const gina = createMemberUser('boundary-scope-gina');
    const hank = createMemberUser('boundary-scope-hank');
    const ginaKey = ownedKey(gina, 'gina-key');
    const hankKey = ownedKey(hank, 'hank-key');
    relayRow(ginaKey.id, { model: 'gina-model' });
    relayRow(hankKey.id, { model: 'hank-model' });

    const adminResponse = await adminStatsRoute.GET(
      jsonRequest(`${BASE}/api/admin/stats?range=24h`, { method: 'GET', headers: adminHeaders() }),
    );
    expect(adminResponse.status).toBe(200);
    const instanceWide = (await readJson<{ data: StatsPayload }>(adminResponse)).data;
    expect(instanceWide.totals.requests).toBe(2);
    expect(instanceWide.byModel.map((entry) => entry.model).sort()).toEqual([
      'gina-model',
      'hank-model',
    ]);

    const scoped = await getUsage(sessionHeadersFor(gina.id), '?range=24h');
    expect(scoped.totals.requests).toBe(1);
    expect(scoped.byModel.map((entry) => entry.model)).toEqual(['gina-model']);
    // A scoped read must never narrow the next unscoped read: the scope is an argument.
    const againInstanceWide = await adminStatsRoute.GET(
      jsonRequest(`${BASE}/api/admin/stats?range=24h`, { method: 'GET', headers: adminHeaders() }),
    );
    expect((await readJson<{ data: StatsPayload }>(againInstanceWide)).data.totals.requests).toBe(2);
  });
});

describe('C-ME-API boundary: guards, hostile identifiers and leak sweep', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('keeps exactly the documented envelope keys on each endpoint', async () => {
    const nina = createMemberUser('boundary-envelope-nina');
    const key = ownedKey(nina, 'nina-key');
    relayRow(key.id, { model: 'claude-3' });
    const headers = sessionHeadersFor(nina.id);

    const usage = await readJson<Record<string, unknown>>(
      await usageRoute.GET(jsonRequest(`${BASE}/api/me/usage`, { method: 'GET', headers })),
    );
    expect(Object.keys(usage).sort()).toEqual(['data']);
    expect(Object.keys(usage.data as object).sort()).toEqual([
      'byKey',
      'byModel',
      'range',
      'series',
      'totals',
    ]);

    const logs = await readJson<Record<string, unknown>>(
      await logsRoute.GET(jsonRequest(`${BASE}/api/me/logs`, { method: 'GET', headers })),
    );
    // The paging envelope always states the cursor, `null` included: a client cannot tell
    // "no more pages" from "this endpoint forgot the key" otherwise.
    expect(Object.keys(logs).sort()).toEqual(['data', 'nextCursor']);
    expect(logs.nextCursor).toBeNull();

    for (const [endpoint, handler] of [
      ['models', modelsRoute] as const,
      ['sessions', sessionsRoute] as const,
    ]) {
      const response = await handler.GET(
        jsonRequest(`${BASE}/api/me/${endpoint}`, { method: 'GET', headers }),
      );
      expect(response.status, endpoint).toBe(200);
      const payload = await readJson<Record<string, unknown>>(response);
      expect(Object.keys(payload), endpoint).toEqual(['data']);
      expect(Array.isArray(payload.data), endpoint).toBe(true);
    }

    // An error envelope carries the message and nothing else (no `data: null` decoy).
    const invalid = await readJson<Record<string, unknown>>(
      await logsRoute.GET(
        jsonRequest(`${BASE}/api/me/logs?status=abc`, { method: 'GET', headers }),
      ),
    );
    expect(Object.keys(invalid)).toEqual(['error']);
    expect(Object.keys(invalid.error as object)).toEqual(['message']);
  });

  it('answers every endpoint of the surface with the same 401 envelope for a guest', async () => {
    const responses = await Promise.all([
      usageRoute.GET(jsonRequest(`${BASE}/api/me/usage?range=24h`, { method: 'GET' })),
      logsRoute.GET(jsonRequest(`${BASE}/api/me/logs?limit=10`, { method: 'GET' })),
      modelsRoute.GET(jsonRequest(`${BASE}/api/me/models`, { method: 'GET' })),
      sessionsRoute.GET(jsonRequest(`${BASE}/api/me/sessions`, { method: 'GET' })),
      deleteSession('0123456789abcdef0123456789abcdef', {}),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await readJson<Record<string, unknown>>(response)).toEqual({
        error: { message: 'unauthorized' },
      });
    }
  });

  it('answers a hostile session id with 404 - never a 500 and never a revocation', async () => {
    const iris = createMemberUser('boundary-hostile-iris');
    const iris2 = createMemberUser('boundary-hostile-iris2');
    const laptop = deviceFor(iris, 'iris-laptop');
    const other = deviceFor(iris2, 'iris2-laptop');

    const hostileIds = [
      "' OR 1=1 --",
      '1; DROP TABLE user_sessions; --',
      '../' + other.id,
      'x'.repeat(4_000),
      '会话-id-😀',
      '0',
    ];
    for (const id of hostileIds) {
      const response = await deleteSession(id, laptop.headers);
      expect(response.status, id).toBe(404);
      expect(await readJson<{ error: { message: string } }>(response)).toEqual({
        error: { message: 'session not found' },
      });
    }
    // Nothing of the other account was touched, and the table is still there.
    expect(getSessionById(other.id)?.revoked_at).toBeNull();
    expect((await getSessions(other.headers)).map((entry) => entry.id)).toEqual([other.id]);
  });

  it('rejects hostile log queries with a 400 envelope instead of an empty page', async () => {
    const jane = createMemberUser('boundary-hostile-jane');
    const key = ownedKey(jane, 'jane-key');
    relayRow(key.id, { model: 'claude-3' });
    const headers = sessionHeadersFor(jane.id);

    for (const query of [
      '?cursor=1|',
      '?cursor=%7C1',
      '?status=1e3',
      '?status=-0',
      '?model=' + 'a'.repeat(201),
      // A loose mode is only validated once there is a `model` to match against: a bare
      // `modelMatch` is ignored rather than turning into a wildcard query.
      '?model=claude-3&modelMatch=regex',
    ]) {
      const response = await logsRoute.GET(
        jsonRequest(`${BASE}/api/me/logs${query}`, { method: 'GET', headers }),
      );
      expect(response.status, query).toBe(400);
      const payload = await readJson<{ error?: { message: string }; data?: unknown }>(response);
      expect(payload.error?.message.length).toBeGreaterThan(0);
      expect(payload.data).toBeUndefined();
    }
  });

  it('never returns another account key, log, device or model on any endpoint', async () => {
    const kim = createMemberUser('boundary-leak-kim');
    const leo = createMemberUser('boundary-leak-leo');
    const kimKey = ownedKey(kim, 'kim-key');
    const leoKey = ownedKey(leo, 'leo-key');
    const kimDevice = deviceFor(kim, 'kim-laptop');
    const leoDevice = deviceFor(leo, 'leo-laptop');
    const leoRow = relayRow(leoKey.id, { model: 'leo-secret-model', createdAt: Date.now() - 500 });
    relayRow(kimKey.id, { model: 'kim-model' });
    upsertModel({ modelId: 'leo-secret-model', provider: 'openai', note: 'leo note' });

    const responses = [
      await usageRoute.GET(jsonRequest(`${BASE}/api/me/usage?range=30d`, { method: 'GET', headers: kimDevice.headers })),
      await logsRoute.GET(jsonRequest(`${BASE}/api/me/logs?limit=200`, { method: 'GET', headers: kimDevice.headers })),
      await modelsRoute.GET(jsonRequest(`${BASE}/api/me/models`, { method: 'GET', headers: kimDevice.headers })),
      await sessionsRoute.GET(jsonRequest(`${BASE}/api/me/sessions`, { method: 'GET', headers: kimDevice.headers })),
    ];
    for (const response of responses) {
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toContain(leoKey.id);
      expect(body).not.toContain(leoRow);
      expect(body).not.toContain(leoDevice.id);
      expect(body).not.toContain('leo-laptop');
    }
    // The *catalog* is instance-wide by design (it is the operator's model list, not an
    // account's history), so a shared model name is legitimately visible - what must never
    // travel with it is an owner, a key or a device. Pinned so the sweep cannot be read as
    // "nothing shared may cross the boundary".
    expect(JSON.stringify(await getModelIds(kimDevice.headers))).toContain('leo-secret-model');
    // Kim's own surface still works: the sweep is not passing because everything is empty.
    expect((await getSessions(kimDevice.headers)).map((entry) => entry.id)).toEqual([kimDevice.id]);
  });
});
