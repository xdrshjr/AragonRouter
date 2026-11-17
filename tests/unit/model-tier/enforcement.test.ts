import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as adminKeysRoute from '@/app/api/admin/keys/route';
import * as modelGrantsRoute from '@/app/api/admin/models/[id]/grants/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import * as chatRoute from '@/app/api/v1/chat/completions/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import { authorizeModelAccess } from '@/lib/api-helpers';
import { createApiKey, createApiKeyForActor, type KeyActor } from '@/lib/apikeys';
import { execute, queryAll, queryOne } from '@/lib/db';
import { findModelByModelId, setTierGrant, upsertModel } from '@/lib/model-catalog';
import { createProvider } from '@/lib/providers';
import { createUser, deleteUser, updateUser } from '@/lib/users';
import type { UserTier } from '@/lib/types';
import {
  TEST_MEMBER_PASSWORD,
  adminHeaders,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ENFORCE: the two relay entry points refuse a model the caller's tier may not use.
 *
 * Every case is exercised over both protocols (Anthropic `/v1/messages` and OpenAI
 * `/v1/chat/completions`) because the check lives in `api-helpers`, above the protocol
 * specific relay: a regression that only patches one route must fail here.
 *
 * What "refused" means, and why each assertion exists:
 *  - `403` with the C2 `permission_error` body (client SDKs need that shape);
 *  - `fetch` never called - no upstream was touched, no tokens were spent;
 *  - exactly one `request_logs` row, `status = 403`, `error = 'tier_denied'`, no tokens,
 *    so the refusal is auditable and never counted as usage;
 *  - for the allowed side, the relay really did run (no over-blocking).
 *
 * ESC-1 is pinned here too: a key whose owner account is no longer active is refused at
 * the authentication layer with the plain 401, so the tier layer never sees it.
 */

const BASE = 'http://localhost';
const NOW = 1_700_000_000_000;

interface ProtocolCase {
  name: string;
  path: string;
  handler: (request: Request) => Promise<Response>;
  protocol: 'anthropic' | 'openai';
  relayPath: string;
}

const PROTOCOLS: ProtocolCase[] = [
  {
    name: 'anthropic',
    path: '/api/v1/messages',
    handler: messagesRoute.POST,
    protocol: 'anthropic',
    relayPath: '/v1/messages',
  },
  {
    name: 'openai',
    path: '/api/v1/chat/completions',
    handler: chatRoute.POST,
    protocol: 'openai',
    relayPath: '/v1/chat/completions',
  },
];

interface TierCase {
  tier: UserTier;
  /** A model explicitly closed for this tier. */
  denied: string;
  /** A model this tier may still use (closed for a different tier only). */
  allowed: string;
}

const TIERS: TierCase[] = [
  { tier: 'basic', denied: 'gate-basic', allowed: 'gate-standard' },
  { tier: 'standard', denied: 'gate-standard', allowed: 'gate-basic' },
  { tier: 'premium', denied: 'gate-premium', allowed: 'gate-basic' },
];

interface MemberFixture {
  userId: string;
  actor: KeyActor;
  apiKey: string;
  apiKeyId: string;
}

function createMember(tier: UserTier, username: string): MemberFixture {
  const user = createUser({ username, password: TEST_MEMBER_PASSWORD, tier }, NOW);
  const actor: KeyActor = { userId: user.id, role: 'member' };
  const keyId = `key-${username}`;
  const created = createApiKeyForActor('member key', actor, keyId, {}, NOW);
  return { userId: user.id, actor, apiKey: created.key, apiKeyId: keyId };
}

/**
 * One model per tier, closed for exactly that tier: the same catalog then proves both
 * "this tier is refused" and "another tier is not" without rebuilding rows per test.
 */
function seedGatedCatalog(): void {
  for (const entry of TIERS) {
    upsertModel({ modelId: entry.denied }, NOW);
    upsertModel({ modelId: entry.allowed }, NOW);
  }
  setTierGrant('gate-basic', 'basic', false);
  setTierGrant('gate-standard', 'standard', false);
  setTierGrant('gate-premium', 'premium', false);
}

function seedProviders(): void {
  createProvider({
    name: 'anthropic-main',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'sk-ant-upstream-secret',
  });
  createProvider({
    name: 'openai-main',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-openai-upstream-secret',
  });
}

function stubRelayFetch() {
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          model: 'relayed',
          usage: { prompt_tokens: 3, completion_tokens: 4 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function relayRequest(target: ProtocolCase, apiKey: string, body: unknown): Request {
  return jsonRequest(`${BASE}${target.path}`, { body, headers: { 'x-api-key': apiKey } });
}

function logRows(): Array<Record<string, unknown>> {
  return queryAll<Record<string, unknown>>('SELECT * FROM request_logs ORDER BY created_at ASC');
}

beforeEach(() => {
  prepareTestEnv();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('enforcement: tier x allowed/denied x both protocols', () => {
  for (const target of PROTOCOLS) {
    for (const entry of TIERS) {
      it(`${target.name} / ${entry.tier} refuses a model the tier may not use`, async () => {
        seedGatedCatalog();
        seedProviders();
        const member = createMember(entry.tier, `blocked-${target.name}-${entry.tier}`);
        const fetchMock = stubRelayFetch();

        const response = await target.handler(
          relayRequest(target, member.apiKey, { model: entry.denied, messages: [] }),
        );

        expect(response.status).toBe(403);
        expect(response.headers.get('content-type')).toContain('application/json');
        expect(await readJson(response)).toEqual({
          type: 'error',
          error: {
            type: 'permission_error',
            message: `model "${entry.denied}" is not available for your tier`,
          },
        });
        expect(fetchMock).not.toHaveBeenCalled();

        const rows = logRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          protocol: target.protocol,
          path: target.relayPath,
          model: entry.denied,
          upstream: null,
          status: 403,
          latency_ms: 0,
          input_tokens: null,
          output_tokens: null,
          api_key_id: member.apiKeyId,
          error: 'tier_denied',
          stream: 0,
        });
      });

      it(`${target.name} / ${entry.tier} relays a model the tier may use`, async () => {
        seedGatedCatalog();
        seedProviders();
        const member = createMember(entry.tier, `allowed-${target.name}-${entry.tier}`);
        const fetchMock = stubRelayFetch();

        const response = await target.handler(
          relayRequest(target, member.apiKey, { model: entry.allowed, messages: [] }),
        );

        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const rows = logRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.status).toBe(200);
        expect(rows[0]?.error).toBeNull();
      });
    }
  }

  it('follows a tier change without touching the key', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'tier-moves');
    const fetchMock = stubRelayFetch();

    const refused = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );
    expect(refused.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    updateUser(member.userId, { tier: 'premium' }, NOW + 1_000);
    const allowed = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );
    expect(allowed.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('enforcement: nothing is intercepted without a usable model', () => {
  const bodies: Array<[string, Record<string, unknown>]> = [
    ['missing', { messages: [] }],
    ['null', { model: null }],
    ['numeric', { model: 42 }],
    ['array', { model: ['gate-basic'] }],
    ['empty string', { model: '' }],
    ['whitespace only', { model: '   ' }],
    ['object', { model: { id: 'gate-basic' } }],
  ];

  for (const target of PROTOCOLS) {
    for (const [index, [label, body]] of bodies.entries()) {
      it(`${target.name} forwards a body whose model is ${label}`, async () => {
        seedGatedCatalog();
        seedProviders();
        const member = createMember('basic', `nomodel-${target.protocol}-${index}`);
        const fetchMock = stubRelayFetch();

        const response = await target.handler(relayRequest(target, member.apiKey, body));

        expect(response.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const denials = queryOne<{ count: number }>(
          "SELECT COUNT(*) AS count FROM request_logs WHERE error = 'tier_denied'",
        );
        expect(Number(denials?.count)).toBe(0);
      });
    }
  }

  it('decides on the cleaned model name, not on control characters around it', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'padded-model');
    const fetchMock = stubRelayFetch();

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: '  gate-basic\u0000\r\n' }),
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    const body = await readJson<{ error: { message: string } }>(response);
    expect(body.error.message).toBe('model "gate-basic" is not available for your tier');
    expect(logRows()[0]?.model).toBe('gate-basic');
  });

  it('never lets a hostile model name forge the error body', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'hostile-model');
    stubRelayFetch();

    // The catalog stores the name with control characters stripped (C-CATALOG), so this
    // still matches the grant row; what matters is that neither the JSON body nor the
    // audit row can carry the CRLF / quote payload through.
    const hostile = 'gate-basic"}\r\n{"type":"error","error":{"type":"api_error"}}';
    upsertModel({ modelId: hostile }, NOW);
    setTierGrant('gate-basic"}{"type":"error","error":{"type":"api_error"}}', 'basic', false);

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: hostile }),
    );

    expect(response.status).toBe(403);
    const raw = await response.text();
    expect(raw).not.toContain('\r');
    expect(raw).not.toContain('\n');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['error', 'type']);
    expect(parsed.type).toBe('error');
    expect((parsed.error as { type: string }).type).toBe('permission_error');
    expect(logRows()[0]?.model).not.toContain('\n');
  });
});

describe('enforcement: unrestricted credentials keep their old behaviour', () => {
  it('relays a catalog-closed model for a system level key', async () => {
    seedGatedCatalog();
    seedProviders();
    const system = createApiKey('system', 'key-system');
    const fetchMock = stubRelayFetch();

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, system.key, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryAll("SELECT * FROM request_logs WHERE error = 'tier_denied'")).toHaveLength(0);
  });

  it('relays a catalog-closed model for an admin owned key', async () => {
    seedGatedCatalog();
    seedProviders();
    const admin = createUser(
      { username: 'enforce-admin', password: TEST_MEMBER_PASSWORD, role: 'admin' },
      NOW,
    );
    const created = createApiKeyForActor(
      'admin key',
      { userId: admin.id, role: 'admin' },
      'key-admin-owned',
      { ownerUserId: admin.id },
      NOW,
    );
    const fetchMock = stubRelayFetch();

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, created.key, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the 401 for an unknown key on both routes', async () => {
    seedProviders();
    const fetchMock = stubRelayFetch();

    for (const target of PROTOCOLS) {
      const response = await target.handler(
        relayRequest(target, `ar-${'0'.repeat(32)}`, { model: 'gate-basic' }),
      );
      expect(response.status, target.name).toBe(401);
      expect(await readJson(response), target.name).toEqual({
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logRows()).toHaveLength(0);
  });
});

describe('enforcement: ESC-1, the account status gate lives in authentication', () => {
  for (const target of PROTOCOLS) {
    it(`${target.name} refuses a disabled owner key like an unknown key`, async () => {
      seedGatedCatalog();
      seedProviders();
      const member = createMember('premium', `disabled-${target.name}`);
      const fetchMock = stubRelayFetch();
      updateUser(member.userId, { status: 'disabled' }, NOW + 1_000);

      const response = await target.handler(
        relayRequest(target, member.apiKey, { model: 'gate-basic' }),
      );

      expect(response.status).toBe(401);
      expect(await readJson(response)).toEqual({
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(logRows()).toHaveLength(0);
    });
  }

  it('re-enables the same key when the account comes back', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('premium', 'reenabled');
    const fetchMock = stubRelayFetch();
    updateUser(member.userId, { status: 'disabled' }, NOW + 1_000);
    updateUser(member.userId, { status: 'active' }, NOW + 2_000);

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // RT-1: deleting an account revokes its keys, and a key whose owner is gone is refused by the
  // authentication layer. It used to authenticate and be held to the lowest tier (403 + audit).
  it('refuses the key of a deleted account like an unknown key', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('premium', 'deleted-owner');
    const fetchMock = stubRelayFetch();
    expect(deleteUser(member.userId)).toBe(true);

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logRows()).toHaveLength(0);
  });

  it('refuses a key whose owner row is gone although the key was never revoked', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('premium', 'dangling-owner');
    const fetchMock = stubRelayFetch();
    execute('DELETE FROM user_sessions WHERE user_id = ?', [member.userId]);
    execute('DELETE FROM users WHERE id = ?', [member.userId]);

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('enforcement: the denial audit is best effort', () => {
  it('still answers the clean 403 when the log row cannot be written', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'no-log-table');
    const fetchMock = stubRelayFetch();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    execute('DROP TABLE request_logs');

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({
      type: 'error',
      error: {
        type: 'permission_error',
        message: 'model "gate-basic" is not available for your tier',
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
    expect(String(consoleError.mock.calls[0]?.[0])).toContain('tier denial');
  });

  it('answers a streaming refusal with JSON, not an SSE body', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'stream-denied');
    const fetchMock = stubRelayFetch();

    for (const target of PROTOCOLS) {
      const response = await target.handler(
        relayRequest(target, member.apiKey, { model: 'gate-basic', stream: true }),
      );

      expect(response.status, target.name).toBe(403);
      expect(response.headers.get('content-type'), target.name).toContain('application/json');
      expect(await readJson(response), target.name).toMatchObject({
        type: 'error',
        error: { type: 'permission_error' },
      });
    }

    expect(fetchMock).not.toHaveBeenCalled();
    expect(logRows()).toHaveLength(2);
    for (const row of logRows()) {
      expect(row).toMatchObject({ status: 403, error: 'tier_denied', stream: 0 });
    }
  });
});

/* ------------------------------------------------------------------ *
 * Cross-module boundaries.
 *
 * C-ENFORCE is a *consumer*: the grant matrix is written by tier-api (the admin wire),
 * the tier is written by tier-core, and the credentials are minted either by the
 * self-service wire or by the admin key wire. Every case below therefore drives the
 * producer's real route handler and then the relay entry point, so a drift between the
 * two packages (a changed body, a dropped `ownerUserId`, a different id) fails here and
 * not in production.
 * ------------------------------------------------------------------ */

/** The catalog row id, i.e. what `GET /api/admin/models` publishes and `[id]` accepts. */
function catalogRowId(modelId: string): string {
  const model = findModelByModelId(modelId);
  if (!model) throw new Error(`model ${modelId} is not in the catalog`);
  return model.id;
}

/** C-MODELS-WIRE `PUT /api/admin/models/[id]/grants` through the real handler. */
async function putGrant(
  modelId: string,
  tier: UserTier,
  allowed: boolean,
  headers: Record<string, string>,
): Promise<Response> {
  const id = catalogRowId(modelId);
  return modelGrantsRoute.PUT(
    jsonRequest(`${BASE}/api/admin/models/${id}/grants`, {
      method: 'PUT',
      headers,
      body: { tier, allowed },
    }),
    routeContext({ id }),
  );
}

describe('enforcement: the admin wire drives the relay (tier-api -> enforce)', () => {
  it('refuses the model as soon as an admin closes the cell, and only for that tier', async () => {
    seedProviders();
    upsertModel({ modelId: 'wire-model' }, NOW);
    const basicMember = createMember('basic', 'wire-basic');
    const standardMember = createMember('standard', 'wire-standard');
    const fetchMock = stubRelayFetch();
    const admin = adminHeaders();

    // A fresh catalogue entry is open for every tier (C-CATALOG default).
    const open = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, basicMember.apiKey, { model: 'wire-model' }),
    );
    expect(open.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const closed = await putGrant('wire-model', 'basic', false, admin);
    expect(closed.status).toBe(200);
    expect(await readJson(closed)).toEqual({
      data: { modelId: 'wire-model', tier: 'basic', allowed: false },
    });

    const refused = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, basicMember.apiKey, { model: 'wire-model' }),
    );
    expect(refused.status).toBe(403);
    expect(await readJson(refused)).toEqual({
      type: 'error',
      error: {
        type: 'permission_error',
        message: 'model "wire-model" is not available for your tier',
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logRows().filter((row) => row.error === 'tier_denied')).toHaveLength(1);

    // A cell is per tier: the standard member keeps its access through the other protocol.
    const standardAllowed = await chatRoute.POST(
      relayRequest(PROTOCOLS[1]!, standardMember.apiKey, { model: 'wire-model' }),
    );
    expect(standardAllowed.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const reopened = await putGrant('wire-model', 'basic', true, admin);
    expect(reopened.status).toBe(200);
    const allowedAgain = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, basicMember.apiKey, { model: 'wire-model' }),
    );
    expect(allowedAgain.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('leaves the matrix alone when a member session tries to open a closed cell', async () => {
    seedProviders();
    upsertModel({ modelId: 'guard-model' }, NOW);
    setTierGrant('guard-model', 'basic', false);
    const member = createMember('basic', 'guard-member');
    const fetchMock = stubRelayFetch();

    const attempt = await putGrant(
      'guard-model',
      'basic',
      true,
      sessionHeadersFor(member.userId),
    );

    expect(attempt.status).toBe(403);
    expect(await readJson(attempt)).toEqual({ error: { message: 'forbidden' } });

    const stillRefused = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'guard-model' }),
    );
    expect(stillRefused.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('enforcement: the credential wire hands the tier through (tier-api -> enforce)', () => {
  it('enforces the tier of a key minted by POST /api/me/keys', async () => {
    seedGatedCatalog();
    seedProviders();
    const user = createUser(
      { username: 'me-keys-basic', password: TEST_MEMBER_PASSWORD, tier: 'basic' },
      NOW,
    );
    const fetchMock = stubRelayFetch();

    const created = await meKeysRoute.POST(
      jsonRequest(`${BASE}/api/me/keys`, {
        headers: sessionHeadersFor(user.id),
        body: { name: 'self service key' },
      }),
    );
    expect(created.status).toBe(201);
    const payload = await readJson<{
      data: { id: string; key: string; ownerUserId: string | null };
    }>(created);
    expect(payload.data.ownerUserId).toBe(user.id);

    const refused = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, payload.data.key, { model: 'gate-basic' }),
    );
    expect(refused.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logRows()[0]?.api_key_id).toBe(payload.data.id);
    expect(logRows()[0]?.error).toBe('tier_denied');

    const allowed = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, payload.data.key, { model: 'gate-standard' }),
    );
    expect(allowed.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a system level key minted by POST /api/admin/keys unrestricted', async () => {
    seedGatedCatalog();
    seedProviders();
    const fetchMock = stubRelayFetch();

    const created = await adminKeysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, {
        headers: adminHeaders(),
        body: { name: 'system level key', ownerUserId: null },
      }),
    );
    expect(created.status).toBe(200);
    const payload = await readJson<{ data: { key: string; ownerUserId: string | null } }>(created);
    expect(payload.data.ownerUserId).toBeNull();

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, payload.data.key, { model: 'gate-basic' }),
    );
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(queryAll("SELECT * FROM request_logs WHERE error = 'tier_denied'")).toHaveLength(0);
  });

  it('enforces the owner tier of a key an admin minted for a member', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createUser(
      { username: 'owned-by-admin', password: TEST_MEMBER_PASSWORD, tier: 'standard' },
      NOW,
    );
    const fetchMock = stubRelayFetch();

    const created = await adminKeysRoute.POST(
      jsonRequest(`${BASE}/api/admin/keys`, {
        headers: adminHeaders(),
        body: { name: 'admin issued', ownerUserId: member.id },
      }),
    );
    expect(created.status).toBe(200);
    const payload = await readJson<{ data: { key: string; ownerUserId: string | null } }>(created);
    expect(payload.data.ownerUserId).toBe(member.id);

    const refused = await chatRoute.POST(
      relayRequest(PROTOCOLS[1]!, payload.data.key, { model: 'gate-standard' }),
    );
    expect(refused.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('enforcement: every refused attempt is audited exactly once', () => {
  it('audits each repeat of the same refusal and never counts a token', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'repeat-denied');
    const fetchMock = stubRelayFetch();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await messagesRoute.POST(
        relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
      );
      expect(response.status).toBe(403);
    }

    expect(fetchMock).not.toHaveBeenCalled();
    const rows = logRows();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({
        status: 403,
        error: 'tier_denied',
        model: 'gate-basic',
        api_key_id: member.apiKeyId,
        input_tokens: null,
        output_tokens: null,
      });
    }
    // Tokens stay NULL, so a refusal never pollutes the usage totals.
    const usage = queryOne<{ tokens: number | null }>(
      'SELECT SUM(input_tokens) AS tokens FROM request_logs',
    );
    expect(usage?.tokens).toBeNull();
  });

  it('keeps concurrent refusals independent across both protocols', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'concurrent-denied');
    const fetchMock = stubRelayFetch();

    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, index) => {
        const target = PROTOCOLS[index % PROTOCOLS.length]!;
        return target.handler(relayRequest(target, member.apiKey, { model: 'gate-basic' }));
      }),
    );

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await readJson(response)).toMatchObject({
        type: 'error',
        error: { type: 'permission_error' },
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const rows = logRows();
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.error === 'tier_denied')).toHaveLength(4);
    expect(rows.filter((row) => row.protocol === 'anthropic')).toHaveLength(2);
    expect(rows.filter((row) => row.protocol === 'openai')).toHaveLength(2);
  });

  it('keeps a concurrent allowed relay and a refusal apart', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'mixed-race');
    const fetchMock = stubRelayFetch();

    const [allowed, refused] = await Promise.all([
      messagesRoute.POST(relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-standard' })),
      messagesRoute.POST(relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' })),
    ]);

    expect(allowed.status).toBe(200);
    expect(refused.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const rows = logRows();
    expect(rows.filter((row) => row.status === 200)).toHaveLength(1);
    expect(rows.filter((row) => row.error === 'tier_denied')).toHaveLength(1);
  });
});

describe('enforcement: the gate never becomes the body validator', () => {
  const malformed: Array<[string, string]> = [
    ['malformed JSON', '{not json'],
    ['an array root', '[{"model":"gate-basic"}]'],
    ['an empty body', ''],
  ];

  for (const target of PROTOCOLS) {
    for (const [index, [label, raw]] of malformed.entries()) {
      it(`${target.name} answers 400 for ${label} without a denial row`, async () => {
        seedGatedCatalog();
        seedProviders();
        const member = createMember('basic', `bad-${target.protocol}-${index}`);
        const fetchMock = stubRelayFetch();

        const response = await target.handler(
          jsonRequest(`${BASE}${target.path}`, {
            body: raw,
            headers: { 'x-api-key': member.apiKey },
          }),
        );

        expect(response.status).toBe(400);
        const body = await readJson<{ type: string; error: { type: string } }>(response);
        expect(body.type).toBe('error');
        expect(body.error.type).toBe('invalid_request_error');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(logRows()).toHaveLength(0);
      });
    }
  }

  it('answers 413 before the tier check for an oversized body', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'oversize-denied');
    const fetchMock = stubRelayFetch();
    process.env.MAX_REQUEST_BODY_BYTES = '64';
    try {
      const big = JSON.stringify({
        model: 'gate-basic',
        messages: [{ role: 'user', content: 'x'.repeat(200) }],
      });

      const response = await messagesRoute.POST(
        jsonRequest(`${BASE}/api/v1/messages`, {
          body: big,
          headers: { 'x-api-key': member.apiKey },
        }),
      );

      expect(response.status).toBe(413);
      const body = await readJson<{ type: string; error: { type: string } }>(response);
      expect(body.error.type).toBe('request_too_large');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(queryAll("SELECT * FROM request_logs WHERE error = 'tier_denied'")).toHaveLength(0);
    } finally {
      delete process.env.MAX_REQUEST_BODY_BYTES;
    }
  });
});

describe('enforcement: the C-ENFORCE gate as a standalone contract', () => {
  const GATE_URL = `${BASE}/api/v1/messages`;

  it('hands back {ok:true} when the body carries no usable model', () => {
    seedGatedCatalog();
    const member = createMember('basic', 'gate-shape');
    const request = new Request(GATE_URL, { method: 'POST' });
    const apiKey = { id: member.apiKeyId, ownerUserId: member.userId };
    const bodies: unknown[] = [
      null,
      undefined,
      {},
      { model: null },
      { model: 7 },
      { model: [] },
      { model: { id: 'gate-basic' } },
      { model: '   ' },
    ];

    for (const body of bodies) {
      expect(authorizeModelAccess(request, apiKey, body as Record<string, unknown>)).toEqual({
        ok: true,
      });
    }
    expect(queryAll("SELECT * FROM request_logs WHERE error = 'tier_denied'")).toHaveLength(0);
  });

  it('answers the C2 403 and audits it for a denied model', async () => {
    seedGatedCatalog();
    const member = createMember('basic', 'gate-contract-denied');
    const request = new Request(GATE_URL, { method: 'POST' });

    const verdict = authorizeModelAccess(
      request,
      { id: member.apiKeyId, ownerUserId: member.userId },
      { model: 'gate-basic' },
    );

    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('expected the gate to refuse the model');
    expect(verdict.response.status).toBe(403);
    expect(await readJson(verdict.response)).toEqual({
      type: 'error',
      error: {
        type: 'permission_error',
        message: 'model "gate-basic" is not available for your tier',
      },
    });
    const rows = logRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 403,
      error: 'tier_denied',
      latency_ms: 0,
      stream: 0,
      api_key_id: member.apiKeyId,
    });
  });

  it('treats a null ownerUserId as a system level key', () => {
    seedGatedCatalog();
    const request = new Request(GATE_URL, { method: 'POST' });

    expect(
      authorizeModelAccess(
        request,
        { id: 'key-system', ownerUserId: null },
        { model: 'gate-basic' },
      ),
    ).toEqual({ ok: true });
  });

  it('fails closed with the C2 shape when the grant table cannot be read', async () => {
    seedGatedCatalog();
    const member = createMember('basic', 'gate-db-down');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    execute('DROP TABLE model_tier_grants');
    const request = new Request(GATE_URL, { method: 'POST' });

    const verdict = authorizeModelAccess(
      request,
      { id: member.apiKeyId, ownerUserId: member.userId },
      { model: 'gate-basic' },
    );

    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error('expected the gate to fail closed');
    expect(verdict.response.status).toBe(500);
    expect(verdict.response.headers.get('content-type')).toContain('application/json');
    expect(await readJson(verdict.response)).toEqual({
      type: 'error',
      error: { type: 'api_error', message: 'internal error while checking model access' },
    });
    expect(consoleError).toHaveBeenCalled();
  });

  it('never relays when the tier check itself fails', async () => {
    seedGatedCatalog();
    seedProviders();
    const member = createMember('basic', 'db-down-route');
    const fetchMock = stubRelayFetch();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    execute('DROP TABLE model_tier_grants');

    const response = await messagesRoute.POST(
      relayRequest(PROTOCOLS[0]!, member.apiKey, { model: 'gate-basic' }),
    );

    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readJson(response)).toEqual({
      type: 'error',
      error: { type: 'api_error', message: 'internal error while checking model access' },
    });
  });
});
