/**
 * C-ME-API / C-CLIENT: the member self-service surface of the console client.
 *
 * `fetch` is a recorder here, so every assertion pins the exact URL, method, request policy
 * and envelope handling `@/components/console/api` performs for
 * `GET /api/me/usage|logs|models|sessions` and `DELETE /api/me/sessions/[id]`. The two things
 * a panel cannot defend against on its own are asserted explicitly:
 *
 *  - the query string: a filter that is absent or meaningless must not reach the URL (an empty
 *    `status=` would make the server answer "no rows" for a filter nobody set), and the
 *    parameter names must match the endpoint character for character;
 *  - the failure policy: a 401 on `/api/me/**` belongs to the signed-in account, so the shell
 *    must be told the session expired (raising `notifySessionExpired`), while a 403 is an
 *    authorization problem the existing `describeApiFailure` copy covers.
 *
 * The boundary suites then drive the same client against the *real* `/api/me/**` handlers over
 * a browser-like cookie jar: parameter names, cursor shape, envelope keys and status mapping
 * are exactly what unit tests on either side of the seam cannot see.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readConsoleClientSource } from './support/console-client-source';
import {
  ADMIN_REQUIRED_MESSAGE,
  ApiError,
  ME_API_BASE,
  SESSION_EXPIRED_MESSAGE,
  createMyKey,
  describeApiFailure,
  fetchAuthState,
  getMyLogs,
  getMyModels,
  getMyUsage,
  isAbortError,
  listMySessions,
  revokeMyKey,
  revokeMySession,
} from '@/components/console/api';
import type { MyLogsQuery } from '@/components/console/api';
import { buildMeLogQuery } from '@/components/console/me/me-copy';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
  watchSessionExpiry,
} from '@/components/console/session-expiry';
import { STATS_RANGES } from '@/components/console/types';
import type {
  MyModelPublic,
  RequestLogPublic,
  StatsPayload,
  UserSessionPublic,
} from '@/components/console/types';
import {
  DEFAULT_LOG_LIMIT,
  MAX_LOG_LIMIT,
  MAX_MODEL_FILTER_LENGTH,
  insertRequestLog,
} from '@/lib/logs';
import { DEFAULT_STATS_RANGE, STATS_RANGES as SERVER_STATS_RANGES } from '@/lib/stats';
import * as meLogsRoute from '@/app/api/me/logs/route';
import * as meModelsRoute from '@/app/api/me/models/route';
import * as meSessionIdRoute from '@/app/api/me/sessions/[id]/route';
import * as meSessionsRoute from '@/app/api/me/sessions/route';
import * as meUsageRoute from '@/app/api/me/usage/route';
import { createApiKeyForActor, revokeApiKey } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { upsertModel } from '@/lib/model-catalog';
import { createSession } from '@/lib/sessions';
import { createUser } from '@/lib/users';
import type { UserPublic } from '@/lib/types';
import { BASE_URL, SESSION_COOKIE_NAME, prepareGatewayEnv } from './support/admin-harness';

interface Recorded {
  url: string;
  init: RequestInit | undefined;
}

const calls: Recorded[] = [];

function respondWith(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return new Response(text, { status, headers: { 'content-type': 'application/json' } });
    }),
  );
}

function lastCall(): Recorded {
  const call = calls[calls.length - 1];
  if (!call) throw new Error('no fetch call was recorded');
  return call;
}

function headersOf(call: Recorded): Record<string, string> {
  return (call.init?.headers ?? {}) as Record<string, string>;
}

const STATS_PAYLOAD = {
  range: '7d',
  totals: { requests: 12, inputTokens: 1200, outputTokens: 3400, errorRate: 0, avgLatencyMs: 210 },
  series: [],
  byModel: [{ model: 'claude-sonnet-4-5', requests: 12, inputTokens: 1200, outputTokens: 3400 }],
  byKey: [],
};

const LOG_ROW = {
  id: 'log-1',
  createdAt: '2025-01-01T00:00:00.000Z',
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'claude-sonnet-4-5',
  upstream: 'https://api.anthropic.com',
  status: 200,
  latencyMs: 91,
  inputTokens: 12,
  outputTokens: 34,
  apiKeyId: 'key-1',
  error: null,
  stream: false,
};

const MODEL_ROW = {
  modelId: 'claude-sonnet-4-5',
  displayName: 'Sonnet 4.5',
  provider: 'Anthropic',
  note: null,
};

const SESSION_ROW = {
  id: 'sess-1',
  createdAt: '2025-01-01T00:00:00.000Z',
  lastSeenAt: '2025-01-02T00:00:00.000Z',
  expiresAt: '2025-01-08T00:00:00.000Z',
  userAgent: 'Mozilla/5.0',
  ip: '203.0.113.7',
  current: true,
};

beforeEach(() => {
  calls.length = 0;
  resetSessionExpiredListeners();
});

afterEach(() => {
  resetSessionExpiredListeners();
  vi.unstubAllGlobals();
});

describe('C-ME-API: request paths and query strings', () => {
  it('asks for usage on /api/me/usage with the window as the only parameter', async () => {
    for (const range of ['24h', '7d', '30d'] as const) {
      calls.length = 0;
      respondWith({ data: { ...STATS_PAYLOAD, range } });
      await getMyUsage(range);
      expect(lastCall().url).toBe(`${ME_API_BASE}/usage?range=${range}`);
      expect(lastCall().init?.method).toBe('GET');
    }
    expect(ME_API_BASE).toBe('/api/me');
  });

  it('falls back to the 7d window when the range is not one the server publishes', async () => {
    respondWith({ data: STATS_PAYLOAD });
    await getMyUsage('90d' as never);
    expect(lastCall().url).toBe(`${ME_API_BASE}/usage?range=7d`);

    calls.length = 0;
    respondWith({ data: STATS_PAYLOAD });
    await getMyUsage(undefined as never);
    expect(lastCall().url).toBe(`${ME_API_BASE}/usage?range=7d`);
  });

  it('sends every logs filter under the contract parameter names, in contract order', async () => {
    const cursor = '2025-01-01T00:00:00.000Z|log-1';
    respondWith({ data: [LOG_ROW], nextCursor: null });
    await getMyLogs({ limit: 20, cursor, status: 429, model: 'claude-sonnet-4-5' });
    expect(lastCall().url).toBe(
      `${ME_API_BASE}/logs?limit=20&cursor=${encodeURIComponent(cursor)}` +
        '&status=429&model=claude-sonnet-4-5',
    );
    expect(lastCall().init?.method).toBe('GET');
    expect(lastCall().url).not.toContain('limit=20&limit=');

    calls.length = 0;
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ cursor: 'a|b' });
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs?cursor=a%7Cb`);

    const query: MyLogsQuery = { limit: 10, cursor: 'x|y', status: 200, model: 'claude' };
    calls.length = 0;
    respondWith({ data: [], nextCursor: null });
    await getMyLogs(query);
    expect(lastCall().url).toBe(
      `${ME_API_BASE}/logs?limit=10&cursor=x%7Cy&status=200&model=claude`,
    );
  });

  it('omits absent, null, empty and blank filters instead of sending empty values', async () => {
    for (const query of [
      undefined,
      {},
      { limit: undefined, cursor: null, status: null, model: null },
      { cursor: '   ', model: '  \t ', status: null },
    ]) {
      calls.length = 0;
      respondWith({ data: [], nextCursor: null });
      await getMyLogs(query);
      expect(lastCall().url).toBe(`${ME_API_BASE}/logs`);
    }
    expect(lastCall().url).not.toMatch(/[?&](cursor|limit|model|status)=/);
  });

  it('clamps the page size and drops a page size that cannot be meant', async () => {
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ limit: 500 });
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs?limit=200`);

    calls.length = 0;
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ limit: 12.9 });
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs?limit=12`);

    for (const limit of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      calls.length = 0;
      respondWith({ data: [], nextCursor: null });
      await getMyLogs({ limit });
      expect(lastCall().url, `limit ${String(limit)} must be dropped`).toBe(`${ME_API_BASE}/logs`);
    }
  });

  it('sends every status the endpoint parses and drops only the unrepresentable ones', async () => {
    // `src/app/api/me/logs/route.ts` accepts `^\d{1,3}$`, i.e. 0..999. The console must not
    // narrow that to its own select list: a status the server would match has to reach it,
    // otherwise the table shows an unfiltered page as if the filter had been empty.
    for (const status of [200, 0, 42, 99, 600, 999]) {
      calls.length = 0;
      respondWith({ data: [], nextCursor: null });
      await getMyLogs({ status });
      expect(lastCall().url, `status ${status} must be sent`).toBe(
        `${ME_API_BASE}/logs?status=${status}`,
      );
    }
    // A non-integer or an out-of-range number cannot be an HTTP status at all, so it is dropped
    // instead of becoming a `400` the panel would have to explain.
    for (const status of [-1, 1000, 4.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      calls.length = 0;
      respondWith({ data: [], nextCursor: null });
      await getMyLogs({ status });
      expect(lastCall().url, `status ${String(status)} must be dropped`).toBe(
        `${ME_API_BASE}/logs`,
      );
    }
  });

  it('trims the model filter and strips control characters', async () => {
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ model: '  claude\u0000-sonnet\n ' });
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs?model=claude-sonnet`);
  });

  it('reads models, sessions and the revocation on the same /api/me base', async () => {
    respondWith({ data: [MODEL_ROW] });
    await getMyModels();
    expect(lastCall().url).toBe(`${ME_API_BASE}/models`);

    calls.length = 0;
    respondWith({ data: [SESSION_ROW] });
    await listMySessions();
    expect(lastCall().url).toBe(`${ME_API_BASE}/sessions`);

    calls.length = 0;
    respondWith({ data: { ok: true } });
    await expect(revokeMySession('sess/1 with space')).resolves.toBeUndefined();
    expect(lastCall().url).toBe(`${ME_API_BASE}/sessions/sess%2F1%20with%20space`);
    expect(lastCall().init?.method).toBe('DELETE');
  });
});

describe('C-ME-API: envelope unwrapping', () => {
  it('returns the usage payload unchanged', async () => {
    respondWith({ data: STATS_PAYLOAD });
    await expect(getMyUsage('7d')).resolves.toEqual(STATS_PAYLOAD);

    respondWith({ data: { range: '7d' } });
    await expect(getMyUsage('7d')).resolves.toEqual({ range: '7d' });
  });

  it('returns the logs page with its cursor, and a null cursor when there is none', async () => {
    respondWith({ data: [LOG_ROW], nextCursor: '2025-01-01T00:00:00.000Z|log-1' });
    const page = await getMyLogs();
    expect(page.data).toHaveLength(1);
    expect(page.data[0]?.id).toBe('log-1');
    expect(page.nextCursor).toBe('2025-01-01T00:00:00.000Z|log-1');

    respondWith({ data: [LOG_ROW] });
    await expect(getMyLogs()).resolves.toMatchObject({ nextCursor: null });

    respondWith({ data: [LOG_ROW], nextCursor: '   ' });
    await expect(getMyLogs()).resolves.toMatchObject({ nextCursor: null });

    respondWith({ data: { rows: [LOG_ROW] } });
    const shapeFailure = await getMyLogs().catch((error: unknown) => error);
    expect(shapeFailure).toBeInstanceOf(ApiError);
    expect((shapeFailure as ApiError).kind).toBe('protocol');
  });

  it('normalises every log row and refuses a row without an id', async () => {
    // Regression (rework 2): `getMyLogs` used to hand `unwrapList`'s cast straight to the table
    // while `getMyModels`/`listMySessions` normalised every row, so a drifted log row reached
    // `mergeLogPages` without an id - a nameless line nobody could address, selected or keyed.
    respondWith({ data: [{ ...LOG_ROW, model: '   ', error: 'upstream reset', stream: 1 }] });
    const page = await getMyLogs();
    expect(page.data[0]).toEqual({
      ...LOG_ROW,
      model: null,
      error: 'upstream reset',
      stream: false,
    });

    for (const id of ['   ', 42, null, undefined]) {
      respondWith({ data: [{ ...LOG_ROW, id }] });
      const failure = await getMyLogs().catch((error: unknown) => error);
      expect(failure, `id ${String(id)} must be refused`).toBeInstanceOf(ApiError);
      expect((failure as ApiError).kind).toBe('protocol');
      expect((failure as ApiError).message).toContain('request log');
    }
  });

  it('coerces the log fields the table formats instead of rendering NaN', async () => {
    respondWith({
      data: [
        { ...LOG_ROW, status: '429', latencyMs: Number.NaN, inputTokens: 0, outputTokens: null },
        { ...LOG_ROW, id: 'log-2', protocol: 'openai', path: null, createdAt: null },
      ],
    });
    const rows = await getMyLogs().then((result) => result.data);
    // A counter of 0 is a real measurement (C-ME-API sends it), so it survives; a missing one
    // stays `null` and the table prints its placeholder instead of "0".
    expect(rows[0]).toMatchObject({ status: 0, latencyMs: 0, inputTokens: 0, outputTokens: null });
    expect(rows[1]).toMatchObject({ protocol: 'openai', status: 200, path: '', createdAt: '' });

    respondWith({ data: [{ ...LOG_ROW, protocol: 'grpc' }] });
    const failure = await getMyLogs().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).kind).toBe('protocol');
  });

  it('normalises the models the plan unlocks and refuses a row without an id', async () => {
    respondWith({
      data: [
        MODEL_ROW,
        { modelId: 'gpt-4o', displayName: '   ', provider: null, note: 'beta' },
        { modelId: 'gpt-4o-mini' },
      ],
    });
    await expect(getMyModels()).resolves.toEqual([
      {
        modelId: 'claude-sonnet-4-5',
        displayName: 'Sonnet 4.5',
        provider: 'Anthropic',
        note: null,
      },
      { modelId: 'gpt-4o', displayName: null, provider: null, note: 'beta' },
      { modelId: 'gpt-4o-mini', displayName: null, provider: null, note: null },
    ]);

    respondWith({ data: [{ displayName: 'nameless' }] });
    const missingId = await getMyModels().catch((error: unknown) => error);
    expect(missingId).toBeInstanceOf(ApiError);
    expect((missingId as ApiError).kind).toBe('protocol');
    expect((missingId as ApiError).message).toContain('model');
  });

  it('marks only a literal true session as the current device', async () => {
    respondWith({
      data: [
        SESSION_ROW,
        { ...SESSION_ROW, id: 'sess-2', current: 'true', ip: null, userAgent: null },
        { id: 'sess-3' },
      ],
    });
    const sessions = await listMySessions();
    expect(sessions.map((session) => session.current)).toEqual([true, false, false]);
    expect(sessions[1]?.ip).toBeNull();
    expect(sessions[2]?.createdAt).toBe('');

    respondWith({ data: [{ current: true }] });
    const missingId = await listMySessions().catch((error: unknown) => error);
    expect(missingId).toBeInstanceOf(ApiError);
    expect((missingId as ApiError).kind).toBe('protocol');
  });

  it('requires the {ok:true} confirmation before reporting a revocation', async () => {
    respondWith({ data: { ok: true } });
    await expect(revokeMySession('sess-1')).resolves.toBeUndefined();

    for (const body of [{ data: {} }, { data: { ok: 'true' } }, { data: null }]) {
      respondWith(body);
      const unconfirmed = await revokeMySession('sess-1').catch((error: unknown) => error);
      expect(unconfirmed).toBeInstanceOf(ApiError);
      expect((unconfirmed as ApiError).kind).toBe('protocol');
      expect((unconfirmed as ApiError).message).toContain('did not confirm');
    }
  });
});

describe('C-ME-API: failure translation', () => {
  /**
   * Every member-scope call - query *and* mutation - answers 401 once the cookie is gone, and
   * each one has to raise the signal exactly once. The POST/DELETE rows are the regression
   * guard for the exemption in `buildFailure`: a member-scope mutation must never be mistaken
   * for the administrator sign-in and skipped.
   */
  type UnauthorizedCall = readonly [string, () => Promise<unknown>, string, string];
  const sessionUrl = `${ME_API_BASE}/sessions/sess-1`;
  const unauthorizedCalls: readonly UnauthorizedCall[] = [
    ['getMyUsage', () => getMyUsage('7d'), `${ME_API_BASE}/usage?range=7d`, 'GET'],
    ['getMyLogs', () => getMyLogs(), `${ME_API_BASE}/logs`, 'GET'],
    ['getMyModels', () => getMyModels(), `${ME_API_BASE}/models`, 'GET'],
    ['listMySessions', () => listMySessions(), `${ME_API_BASE}/sessions`, 'GET'],
    ['revokeMySession', () => revokeMySession('sess-1'), sessionUrl, 'DELETE'],
    ['createMyKey', () => createMyKey('laptop'), `${ME_API_BASE}/keys`, 'POST'],
    ['revokeMyKey', () => revokeMyKey('key-1'), `${ME_API_BASE}/keys/key-1`, 'DELETE'],
  ];

  it('raises the session-expiry signal on a 401 from any /api/me call', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);

    for (const [name, call, url, method] of unauthorizedCalls) {
      expired.mockClear();
      calls.length = 0;
      respondWith({ error: { message: 'unauthorized' } }, 401);
      const failure = await call().catch((error: unknown) => error);
      expect(lastCall().url, `${name} must call ${url}`).toBe(url);
      expect(lastCall().init?.method ?? 'GET').toBe(method);
      expect(failure).toBeInstanceOf(ApiError);
      expect((failure as ApiError).status).toBe(401);
      expect((failure as ApiError).kind).toBe('http');
      // The server's own word is never shown: the shell shows "sign in again" instead.
      expect((failure as ApiError).message).toBe(SESSION_EXPIRED_MESSAGE);
      expect(expired, `${name} must announce the expiry`).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps the /api/auth 401 inline instead of announcing an expired session', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    respondWith({ error: { message: 'unauthorized' } }, 401);
    await expect(fetchAuthState()).rejects.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
  });

  it('translates a 403 with the existing reserved copy and never as an expiry', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    respondWith({ error: { message: 'forbidden' } }, 403);
    const failure = await getMyUsage('7d').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(403);
    // The transport keeps the server token; the readable sentence comes from the layer that
    // already owns it, so a member sees the same wording as on an administrator screen.
    expect((failure as ApiError).message).toBe('forbidden');
    expect(describeApiFailure(failure)).toBe(ADMIN_REQUIRED_MESSAGE);
    expect(expired).not.toHaveBeenCalled();
  });

  it('reports a 404 on revocation with the server message and no expiry signal', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    respondWith({ error: { message: 'session not found' } }, 404);
    const failure = await revokeMySession('sess-9').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
    expect((failure as ApiError).message).toBe('session not found');
    expect(expired).not.toHaveBeenCalled();
  });

  it('turns an unreachable server into readable copy', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const failure = await getMyModels().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(0);
    expect((failure as ApiError).kind).toBe('network');
    expect((failure as ApiError).message).toBe(
      'Unable to reach the console API. Check that the server is running.',
    );
  });

  it('rethrows an abort untouched and refuses a malformed or empty body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }),
    );
    const aborted = await getMyUsage('7d').catch((error: unknown) => error);
    expect(isAbortError(aborted)).toBe(true);

    respondWith('<html>not json</html>');
    const malformed = await getMyLogs().catch((error: unknown) => error);
    expect(malformed).toBeInstanceOf(ApiError);
    expect((malformed as ApiError).kind).toBe('protocol');

    respondWith('');
    const empty = await listMySessions().catch((error: unknown) => error);
    expect(empty).toBeInstanceOf(ApiError);
    expect((empty as ApiError).kind).toBe('protocol');
  });

  it('translates a 500 with an empty body without crying "expired"', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    for (const [, call] of unauthorizedCalls) {
      respondWith('', 500);
      const broken = await call().catch((error: unknown) => error);
      expect(broken).toBeInstanceOf(ApiError);
      expect((broken as ApiError).status).toBe(500);
      expect((broken as ApiError).message).toBe(
        'The server reported an internal error. Check the server output.',
      );
    }
    expect(expired).not.toHaveBeenCalled();
  });
});

describe('C-ME-API: request policy', () => {
  it('keeps the cookie, bypasses caches and asks for JSON on every call', async () => {
    respondWith({ data: STATS_PAYLOAD });
    await getMyUsage('24h');
    expect(lastCall().init?.credentials).toBe('same-origin');
    expect(lastCall().init?.cache).toBe('no-store');
    expect(headersOf(lastCall()).accept).toBe('application/json');
    // Read-only calls must not claim a body they do not send.
    expect(headersOf(lastCall())['content-type']).toBeUndefined();
    expect(lastCall().init?.body).toBeUndefined();

    calls.length = 0;
    respondWith({ data: { ok: true } });
    await revokeMySession('sess-1');
    expect(lastCall().init?.credentials).toBe('same-origin');
    expect(lastCall().init?.body).toBeUndefined();
    expect(headersOf(lastCall())['content-type']).toBeUndefined();
  });

  it('forwards the caller signal so a panel can cancel a superseded query', async () => {
    const controller = new AbortController();
    respondWith({ data: [] });
    await getMyLogs({ limit: 10 }, controller.signal);
    expect(lastCall().init?.signal).toBe(controller.signal);

    calls.length = 0;
    respondWith({ data: [MODEL_ROW] });
    await getMyModels(controller.signal);
    expect(lastCall().init?.signal).toBe(controller.signal);

    calls.length = 0;
    respondWith({ data: [SESSION_ROW] });
    await listMySessions(controller.signal);
    expect(lastCall().init?.signal).toBe(controller.signal);
  });

  it('performs exactly one request per call', async () => {
    respondWith({ data: STATS_PAYLOAD });
    await getMyUsage('30d');
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ status: 200 });
    respondWith({ data: [MODEL_ROW] });
    await getMyModels();
    respondWith({ data: [SESSION_ROW] });
    await listMySessions();
    respondWith({ data: { ok: true } });
    await revokeMySession('sess-1');
    expect(calls).toHaveLength(5);
  });
});

describe('C-CLIENT: one HTTP client, no second fetch pipeline', () => {
  const client = readConsoleClientSource();

  it('keeps exactly one fetch call, and every member function goes through meRequest', () => {
    expect(client.match(/\bfetch\(/g) ?? []).toHaveLength(1);
    for (const call of [
      'meRequest(`/usage',
      'meRequest(`/logs',
      "meRequest('/models'",
      "meRequest('/sessions'",
      'meRequest(`/sessions/${encodeURIComponent(id)}`',
    ]) {
      expect(client, `api.ts no longer calls ${call}`).toContain(call);
    }
  });

  it('keys the sign-in 401 exemption on the admin scope, not on the path alone', () => {
    // Regression (rework 2): the exemption used to be `path === '/session' && method === 'POST'`,
    // so a future member-scope `POST /api/me/session` would answer 401 without ever telling the
    // shell the session is gone - the panel would render an error nobody acts on. Requiring the
    // administrator scope keeps every member-scope call inside the signal policy above.
    expect(client).toContain("scope === 'admin' && path === '/session' && method === 'POST'");
    expect(client).not.toMatch(/if \(!\(path === '\/session' && method === 'POST'\)\)/);
  });

  it('does not import the gateway layer and keeps the endpoint filter budgets', () => {
    expect(client).not.toContain("from '@/lib/");
    // Regression guard: `log-query.ts` narrows a model filter to 128 characters and a status to
    // 100..599 for the administrator logs screen, while `GET /api/me/logs` accepts 200 and
    // 0..999. Routed through those helpers a 129..200 character model name would be rewritten
    // into a filter that matches nothing - an empty table and no error.
    expect(client).not.toContain('normalizeModelFilter');
    expect(client).not.toContain('normalizeStatusFilter');
    expect(client).not.toMatch(/slice\(0,\s*128\)/);
  });

  it('mirrors the member DTOs locally instead of importing them', () => {
    const types = readFileSync(
      fileURLToPath(new URL('../../src/components/console/types.ts', import.meta.url)),
      'utf8',
    );
    expect(types).not.toContain("from '@/lib/");
    // The two mirrors the member surface promises (C-CLIENT): the model row and the normalised
    // logs query. A `src/lib` import would drag the whole gateway into the browser bundle.
    expect(types).toMatch(/export interface MyModelPublic \{/);
    expect(types).toMatch(/export interface MyLogsQuery \{/);
    const mirrored = ['modelId', 'displayName', 'provider', 'note', 'limit', 'cursor', 'status'];
    for (const field of mirrored) {
      expect(types).toContain(field);
    }
  });

  it('exposes the five self-service calls and keeps the transport private', async () => {
    const surface = await import('@/components/console/api');
    for (const name of [
      'getMyUsage',
      'getMyLogs',
      'getMyModels',
      'listMySessions',
      'revokeMySession',
    ] as const) {
      expect(typeof surface[name], `${name} must be exported`).toBe('function');
    }
    // A panel cannot open a second pipeline: the helpers stay module-private.
    expect('sendRequest' in surface).toBe(false);
    expect('meRequest' in surface).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* C-CLIENT boundary: the console client against the real /api/me handlers    */
/* -------------------------------------------------------------------------- */

/**
 * Cross-module boundary suite: every call below goes through `@/components/console/api`
 * and lands in the *real* member route handlers, with the `aragon_session` cookie kept in a
 * browser-like jar. This is the seam the two work packages share, and the failure it catches is
 * the one unit tests on both sides miss: a client and a gateway that each satisfy their own
 * contract while disagreeing with each other (parameter names, cursor shape, envelope keys,
 * which status turns into which string).
 */

type BoundaryHandler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;

type BoundaryModule = Record<string, BoundaryHandler | undefined>;

interface MeHarness {
  fetch: typeof fetch;
  calls: { method: string; path: string }[];
  setCookie(token: string | null): void;
  reset(): void;
}

const ME_ROUTES: { pattern: RegExp; module: BoundaryModule }[] = [
  { pattern: /^\/api\/me\/usage$/, module: meUsageRoute as unknown as BoundaryModule },
  { pattern: /^\/api\/me\/logs$/, module: meLogsRoute as unknown as BoundaryModule },
  { pattern: /^\/api\/me\/models$/, module: meModelsRoute as unknown as BoundaryModule },
  { pattern: /^\/api\/me\/sessions$/, module: meSessionsRoute as unknown as BoundaryModule },
  {
    pattern: /^\/api\/me\/sessions\/([^/]+)$/,
    module: meSessionIdRoute as unknown as BoundaryModule,
  },
];

/** Install a `fetch` that resolves the published `/api/me/**` URLs to the real handlers. */
function installMeHarness(): MeHarness {
  let token: string | null = null;
  const calls: { method: string; path: string }[] = [];

  const stub = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, BASE_URL);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(
      init?.headers as ConstructorParameters<typeof Headers>[0] | undefined,
    );
    if (token !== null) headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`);
    else headers.delete('cookie');
    calls.push({ method, path: `${url.pathname}${url.search}` });

    const route = ME_ROUTES.find((candidate) => candidate.pattern.test(url.pathname));
    if (!route) throw new Error(`me-harness: unmapped route ${url.pathname}`);
    const handler = route.module[method];
    if (!handler) throw new Error(`me-harness: ${url.pathname} does not implement ${method}`);
    const sessionId = route.pattern.exec(url.pathname)?.[1];
    return handler(
      new Request(url, { method, headers }),
      sessionId === undefined
        ? undefined
        : { params: Promise.resolve({ id: decodeURIComponent(sessionId) }) },
    );
  }) as typeof fetch;

  return {
    fetch: stub,
    calls,
    setCookie(next) {
      token = next;
    },
    reset() {
      token = null;
      calls.length = 0;
    },
  };
}

const BOUNDARY_MEMBER_PASSWORD = 'Passw0rd-Aragon-2026';

function seedMember(username: string): UserPublic {
  return createUser({
    username,
    password: BOUNDARY_MEMBER_PASSWORD,
    role: 'member',
    displayName: 'Boundary Member',
  });
}

/** Mint a real session row for `user` and put its token in the harness' cookie jar. */
function signInHarness(harness: MeHarness, user: UserPublic, userAgent = 'boundary-test'): string {
  const session = createSession(user.id, { userAgent });
  harness.setCookie(session.token);
  return session.sessionId;
}

function seedKey(user: UserPublic, name: string): string {
  return createApiKeyForActor(name, { userId: user.id, role: 'member' }, newId()).public.id;
}

function seedRelayRow(
  apiKeyId: string | null,
  overrides: Partial<Parameters<typeof insertRequestLog>[0]> = {},
): string {
  return insertRequestLog({
    protocol: 'anthropic',
    path: '/v1/messages',
    model: 'claude-sonnet-4-5',
    upstream: 'anthropic-main',
    status: 200,
    latencyMs: 42,
    inputTokens: 3,
    outputTokens: 7,
    apiKeyId,
    stream: false,
    createdAt: Date.now() - 1_000,
    ...overrides,
  });
}

describe('C-CLIENT boundary: the console client drives the real /api/me handlers', () => {
  let harness: MeHarness;

  beforeEach(() => {
    prepareGatewayEnv();
    harness = installMeHarness();
    vi.stubGlobal('fetch', harness.fetch);
  });

  afterEach(() => {
    harness.reset();
  });

  it('reads usage, models and own devices from the shipped handlers', async () => {
    const member = seedMember('boundary-ui-member');
    seedRelayRow(seedKey(member, 'ui-key'), { status: 200, inputTokens: 11, outputTokens: 13 });
    upsertModel({ modelId: 'claude-sonnet-4-5', provider: 'anthropic', note: 'primary' });
    const currentId = signInHarness(harness, member);

    const usage = await getMyUsage('24h');
    expect(usage.range).toBe('24h');
    expect(usage.totals.requests).toBe(1);
    expect(usage.totals.inputTokens).toBe(11);
    expect(harness.calls.at(-1)?.path).toBe('/api/me/usage?range=24h');

    await expect(getMyModels()).resolves.toEqual([
      { modelId: 'claude-sonnet-4-5', displayName: null, provider: 'anthropic', note: 'primary' },
    ]);

    const sessions = await listMySessions();
    expect(sessions.map((session) => session.id)).toEqual([currentId]);
    expect(sessions[0]?.current).toBe(true);
  });

  it('walks the cursor the server issues, page after page, without repeating a row', async () => {
    const member = seedMember('boundary-ui-cursor');
    const keyId = seedKey(member, 'cursor-key');
    const base = Date.now() - 100_000;
    const expected: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      expected.push(
        seedRelayRow(keyId, { createdAt: base + index * 1_000, model: `model-${index}` }),
      );
    }
    signInHarness(harness, member);

    const collected: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const result = await getMyLogs({ limit: 2, cursor });
      collected.push(...result.data.map((row) => row.id));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    // Newest first, every row exactly once: the client's encoding round-trips through the
    // server's `<created_at>|<id>` parser.
    expect(collected).toEqual([...expected].reverse());
    expect(new Set(collected).size).toBe(expected.length);
    expect(harness.calls.some((call) => call.path.includes('cursor='))).toBe(true);
  });

  it('sends filters the endpoint accepts and drops the ones it would refuse', async () => {
    const member = seedMember('boundary-ui-filters');
    const keyId = seedKey(member, 'filter-key');
    const okRow = seedRelayRow(keyId, { status: 200, createdAt: Date.now() - 3_000 });
    const failRow = seedRelayRow(keyId, { status: 503, createdAt: Date.now() - 2_000 });
    signInHarness(harness, member);

    const byStatus = await getMyLogs({ status: 503 });
    expect(byStatus.data.map((row) => row.id)).toEqual([failRow]);
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs?status=503');

    const byModel = await getMyLogs({ model: 'claude-sonnet-4-5' });
    expect(byModel.data.map((row) => row.id)).toEqual([failRow, okRow]);

    // A status the endpoint parses is forwarded even when it matches nothing: the panel must
    // see the real "no rows for this filter" answer, not a silently unfiltered page.
    const unmatched = await getMyLogs({ status: 600 });
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs?status=600');
    expect(unmatched.data).toEqual([]);

    // A value that is not an HTTP status at all is dropped, so the server never answers a 400
    // the panel cannot explain.
    const dropped = await getMyLogs({ status: 1000 });
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs');
    expect(dropped.data.map((row) => row.id)).toEqual([failRow, okRow]);
  });

  it('searches model names up to the endpoint budget and forwards longer ones', async () => {
    const member = seedMember('boundary-ui-model-filter');
    const keyId = seedKey(member, 'model-filter-key');
    // Regression: a model name of 129..200 characters is storable (the relay clips at 200) and
    // matchable by the endpoint. A client-side slice at the shared admin cap (128) rewrote the
    // filter into an exact match no stored row could satisfy - an empty table with no error.
    const longName = `claude-${'x'.repeat(143)}`; // 150 characters
    const longestName = 'm'.repeat(200); // exactly the endpoint's / the relay's ceiling
    const longRow = seedRelayRow(keyId, { model: longName });
    const longestRow = seedRelayRow(keyId, { model: longestName });
    signInHarness(harness, member);

    const byLong = await getMyLogs({ model: longName });
    expect(harness.calls.at(-1)?.path).toBe(`/api/me/logs?model=${longName}`);
    expect(byLong.data.map((row) => row.id)).toEqual([longRow]);

    const byLongest = await getMyLogs({ model: longestName });
    expect(harness.calls.at(-1)?.path).toBe(`/api/me/logs?model=${longestName}`);
    expect(byLongest.data.map((row) => row.id)).toEqual([longestRow]);

    // 201 characters is above what the endpoint (and the relay) store, so the client forwards the
    // filter untouched and the server's readable 400 reaches the caller instead of a silently
    // truncated filter that would render an empty table.
    const tooLong = `${longestName}x`;
    const refused = await getMyLogs({ model: tooLong }).catch((error: unknown) => error);
    expect(harness.calls.at(-1)?.path).toBe(`/api/me/logs?model=${tooLong}`);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(400);
    expect((refused as ApiError).message).toBe('model must be at most 200 characters');
  });

  it('signs a device out, tolerates the repeat and refuses a foreign device', async () => {
    const member = seedMember('boundary-ui-revoke');
    const other = seedMember('boundary-ui-revoke-other');
    const laptopId = signInHarness(harness, member, 'laptop');
    const phone = createSession(member.id, { userAgent: 'phone' });
    const foreign = createSession(other.id, { userAgent: 'foreign-phone' });

    expect((await listMySessions()).map((session) => session.id).sort()).toEqual(
      [laptopId, phone.sessionId].sort(),
    );

    await expect(revokeMySession(phone.sessionId)).resolves.toBeUndefined();
    expect((await listMySessions()).map((session) => session.id)).toEqual([laptopId]);
    // The repeat is the retry-after-a-dropped-response case: still a 200, still resolved.
    await expect(revokeMySession(phone.sessionId)).resolves.toBeUndefined();

    const refused = await revokeMySession(foreign.sessionId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(404);
    expect((refused as ApiError).message).toBe('session not found');
    // The foreign device is untouched: a 404 here is not a silent revocation.
    harness.setCookie(createSession(other.id, { userAgent: 'probe' }).token);
    expect((await listMySessions()).map((session) => session.id)).toContain(foreign.sessionId);
  });

  it('translates the guest answer of every function into one expiry signal', async () => {
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    harness.setCookie(null);

    const guestCalls = [
      () => getMyUsage('7d'),
      () => getMyLogs(),
      () => getMyModels(),
      () => listMySessions(),
      () => revokeMySession('0123456789abcdef0123456789abcdef'),
    ];
    for (const call of guestCalls) {
      const failure = await call().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ApiError);
      expect((failure as ApiError).status).toBe(401);
      expect((failure as ApiError).message).toBe(SESSION_EXPIRED_MESSAGE);
    }
    expect(expired).toHaveBeenCalledTimes(guestCalls.length);
    // Every call really reached the handler, so the 401 is the server's own answer.
    expect(harness.calls).toHaveLength(guestCalls.length);
  });

  it('never shows one member the traffic, keys or devices of another', async () => {
    const alice = seedMember('iso-alice');
    const bob = seedMember('iso-bob');
    seedRelayRow(seedKey(alice, 'alice-key'), { status: 200, inputTokens: 5 });
    const bobRow = seedRelayRow(seedKey(bob, 'bob-key'), { status: 500, model: 'bob-model' });
    const bobSession = createSession(bob.id, { userAgent: 'bob-laptop' });
    signInHarness(harness, alice, 'alice-laptop');

    // Usage: alice's aggregate is her own row, not the instance total.
    const usage = await getMyUsage('24h');
    expect(usage.totals.requests).toBe(1);
    expect(usage.totals.inputTokens).toBe(5);

    // Logs: bob's row is invisible even at the endpoint's maximum page size. Asserting the
    // length too keeps this from passing on an accidentally empty page.
    const logs = await getMyLogs({ limit: 200 });
    expect(logs.data).toHaveLength(1);
    expect(logs.data.map((row) => row.id)).not.toContain(bobRow);

    // Sessions: bob's device is neither listed nor revocable.
    const sessions = await listMySessions();
    expect(sessions.map((session) => session.id)).not.toContain(bobSession.sessionId);
    const refused = await revokeMySession(bobSession.sessionId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(404);
  });

  it('keeps the history of a revoked key inside the owner scope', async () => {
    const member = seedMember('iso-revoked-key');
    const keyId = seedKey(member, 'retired-key');
    const historicRow = seedRelayRow(keyId, { status: 200, inputTokens: 9 });
    signInHarness(harness, member);

    expect(revokeApiKey(keyId)).toBe(true);

    // C-ME-API scope: revoked keys are still the account's history, so neither the aggregate nor
    // the log page may drop those rows once the key is retired.
    const usage = await getMyUsage('7d');
    expect(usage.totals.requests).toBe(1);
    expect(usage.totals.inputTokens).toBe(9);
    expect((await getMyLogs()).data.map((row) => row.id)).toEqual([historicRow]);
  });

  it('round-trips a model filter full of URL metacharacters as one parameter', async () => {
    const member = seedMember('enc-metachars');
    const keyId = seedKey(member, 'enc-key');
    // `&` and `=` would split the query string if they were interpolated unencoded, and `+`
    // would decode to a space under the form encoding `URLSearchParams` uses.
    const hostile = 'vendor/a&b=c+d e';
    const row = seedRelayRow(keyId, { model: hostile });
    seedRelayRow(keyId, { model: 'vendor/a', status: 503 });
    signInHarness(harness, member);

    const page = await getMyLogs({ model: hostile });
    const path = harness.calls.at(-1)?.path ?? '';
    expect(page.data.map((entry) => entry.id)).toEqual([row]);
    // Exactly one filter parameter reached the server and it was not split in two.
    expect(path.startsWith('/api/me/logs?')).toBe(true);
    expect(new URL(path, BASE_URL).searchParams.getAll('model')).toEqual([hostile]);
    expect(new URL(path, BASE_URL).searchParams.has('b')).toBe(false);

    const plus = seedRelayRow(keyId, { model: 'a+b' });
    seedRelayRow(keyId, { model: 'a b' });
    expect((await getMyLogs({ model: 'a+b' })).data.map((entry) => entry.id)).toEqual([plus]);
  });

  it('surfaces a corrupted cursor as a readable 400 instead of silently restarting', async () => {
    const member = seedMember('cursor-corrupt');
    const keyId = seedKey(member, 'corrupt-key');
    seedRelayRow(keyId, { createdAt: Date.now() - 5_000 });
    seedRelayRow(keyId, { createdAt: Date.now() - 4_000 });
    signInHarness(harness, member);

    const failure = await getMyLogs({ cursor: 'not-a-cursor' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(400);
    // A silent page-one restart would look like "there is no more data" and drop rows; the
    // server's own wording has to reach the panel instead.
    expect((failure as ApiError).message).toBe('cursor must have the form <created_at>|<id>');
    expect(describeApiFailure(failure)).toContain('created_at');
  });

  it('forwards status 0 and the paging edges the endpoint documents', async () => {
    const member = seedMember('edge-status');
    const keyId = seedKey(member, 'edge-key');
    const zeroRow = seedRelayRow(keyId, { status: 0, createdAt: Date.now() - 6_000 });
    const secondRow = seedRelayRow(keyId, { status: 200, createdAt: Date.now() - 5_000 });
    const thirdRow = seedRelayRow(keyId, { status: 200, createdAt: Date.now() - 4_000 });
    signInHarness(harness, member);

    // A row written by a request that never got an answer has status 0. A client that narrowed
    // the filter to the admin select list would answer "no rows" for it.
    const byZero = await getMyLogs({ status: 0 });
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs?status=0');
    expect(byZero.data.map((row) => row.id)).toEqual([zeroRow]);

    // limit=1 is the smallest legal page and still reports a cursor to follow.
    const firstPage = await getMyLogs({ limit: 1 });
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs?limit=1');
    expect(firstPage.data.map((row) => row.id)).toEqual([thirdRow]);
    const secondPage = await getMyLogs({ limit: 1, cursor: firstPage.nextCursor });
    expect(secondPage.data.map((row) => row.id)).toEqual([secondRow]);
  });

  it('answers two identical in-flight log requests with the same page', async () => {
    const member = seedMember('race-logs');
    const keyId = seedKey(member, 'race-key');
    seedRelayRow(keyId, { createdAt: Date.now() - 3_000 });
    seedRelayRow(keyId, { createdAt: Date.now() - 2_000 });
    signInHarness(harness, member);

    const [first, second] = await Promise.all([getMyLogs({ limit: 2 }), getMyLogs({ limit: 2 })]);
    expect(first).toEqual(second);
    expect(harness.calls.map((call) => call.path)).toEqual([
      '/api/me/logs?limit=2',
      '/api/me/logs?limit=2',
    ]);
  });

  it('resolves a repeated revoke, including two issued at the same time', async () => {
    const member = seedMember('race-revoke');
    signInHarness(harness, member, 'current-device');
    const phone = createSession(member.id, { userAgent: 'phone' });

    await expect(
      Promise.all([revokeMySession(phone.sessionId), revokeMySession(phone.sessionId)]),
    ).resolves.toEqual([undefined, undefined]);
    // And once more after the fact: a retry after a dropped response is not a 404.
    await expect(revokeMySession(phone.sessionId)).resolves.toBeUndefined();
    expect((await listMySessions()).map((session) => session.id)).not.toContain(phone.sessionId);
  });

  it('ends this device and reports the next call as an expired session exactly once', async () => {
    const member = seedMember('self-signout');
    const currentId = signInHarness(harness, member, 'this-device');
    const expired = vi.fn();
    subscribeSessionExpired(expired);

    await expect(revokeMySession(currentId)).resolves.toBeUndefined();
    const failure = await getMyUsage('7d').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(401);
    expect((failure as ApiError).message).toBe(SESSION_EXPIRED_MESSAGE);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('turns the member panel filter state into the URLs the endpoint parses', async () => {
    // `buildMeLogQuery` lives in the consumer package (member-panels). The seam is the
    // `MyLogsQuery` object it hands over: if the two packages disagreed on strings vs numbers,
    // the client would silently drop the filter and the table would show unfiltered rows - the
    // exact failure this assertion exists to prevent.
    const member = seedMember('consumer-seam');
    signInHarness(harness, member);
    const longModel = `claude-${'y'.repeat(143)}`;
    const cases: { filters: { status: string; model: string }; cursor: string | null }[] = [
      { filters: { status: '503', model: '' }, cursor: null },
      { filters: { status: '', model: 'claude-sonnet-4-5' }, cursor: null },
      { filters: { status: '0', model: longModel }, cursor: '1700000000000|log-9' },
      { filters: { status: '', model: '' }, cursor: null },
    ];

    for (const { filters, cursor } of cases) {
      calls.length = 0;
      respondWith({ data: [], nextCursor: null });
      await getMyLogs(buildMeLogQuery(filters, cursor));
      const url = new URL(lastCall().url, BASE_URL);
      expect(url.pathname).toBe('/api/me/logs');
      expect(url.searchParams.get('limit')).toBe('25');
      expect(url.searchParams.get('status')).toBe(filters.status === '' ? null : filters.status);
      expect(url.searchParams.get('model')).toBe(filters.model === '' ? null : filters.model);
      expect(url.searchParams.get('cursor')).toBe(cursor);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* C-CLIENT contract: the published signatures, pinned at compile time        */
/* -------------------------------------------------------------------------- */

/**
 * Type-level conformance with C-CLIENT - the interface `member-panels` consumes.
 *
 * `tsconfig.json` includes `tests/**`, so `npm run typecheck` compiles this function and every
 * `@ts-expect-error` below asserts a call that *must* be refused. That is the only place the
 * published signature itself is testable: at runtime a `<select>`'s `'429'` string, a second
 * argument on `revokeMySession` or a `MyModelPublic` without `modelId` are all accepted by
 * JavaScript, and the drift would only surface as a wrong URL or a broken panel later.
 */
function assertClientSignatures(): void {
  const controller = new AbortController();

  const usage: Promise<StatsPayload> = getMyUsage('7d');
  const usageWithSignal: Promise<StatsPayload> = getMyUsage('30d', controller.signal);
  // @ts-expect-error C-CLIENT: the window vocabulary is 24h|7d|30d
  getMyUsage('90d');
  // @ts-expect-error C-CLIENT: the second parameter is an AbortSignal, not a controller
  getMyUsage('7d', new AbortController());

  const logs: Promise<{ data: RequestLogPublic[]; nextCursor: string | null }> = getMyLogs();
  const filtered = getMyLogs({ limit: 20, cursor: null, status: 429, model: null });
  const signalled = getMyLogs({ limit: 1 }, controller.signal);
  // @ts-expect-error C-CLIENT: `status` is a number, not the string a <select> hands over
  getMyLogs({ status: '429' });
  // @ts-expect-error C-CLIENT: `limit` is a number
  getMyLogs({ limit: '20' });
  // @ts-expect-error C-CLIENT: `cursor` is a string or null
  getMyLogs({ cursor: 17 });

  const models: Promise<MyModelPublic[]> = getMyModels(controller.signal);
  const sessions: Promise<UserSessionPublic[]> = listMySessions(controller.signal);
  const revoked: Promise<void> = revokeMySession('sess-1');
  // @ts-expect-error C-CLIENT: revokeMySession takes the id only - no signal parameter
  revokeMySession('sess-1', controller.signal);

  // A panel builds the query incrementally, so every field stays optional.
  const emptyQuery: MyLogsQuery = {};
  const model: MyModelPublic = {
    modelId: 'claude-sonnet-4-5',
    displayName: null,
    provider: null,
    note: null,
  };
  // @ts-expect-error C-CLIENT: MyModelPublic always carries the modelId
  const nameless: MyModelPublic = { displayName: 'x', provider: null, note: null };

  void [usage, usageWithSignal, logs, filtered, signalled, models, sessions, revoked];
  void [emptyQuery, model, nameless];
}

describe('C-CLIENT contract: signatures, vocabulary and budgets', () => {
  it('compiles the calls C-CLIENT publishes and refuses the ones it does not', () => {
    // `npm run typecheck` does the asserting; this only keeps the block in the suite's report.
    expect(typeof assertClientSignatures).toBe('function');
  });

  it('offers exactly the usage windows the gateway aggregates', () => {
    // The two vocabularies are separate copies (the console must not import `src/lib`), so a
    // window added on one side only would fall back to `7d` for every caller - a chart that is
    // silently the wrong length. Comparing them is the cheapest possible guard.
    expect([...STATS_RANGES]).toEqual([...SERVER_STATS_RANGES]);
    expect(STATS_RANGES).toContain(DEFAULT_STATS_RANGE);
  });

  it('clamps to the endpoint ceiling and lets the server default page size apply', async () => {
    respondWith({ data: [], nextCursor: null });
    await getMyLogs({ limit: MAX_LOG_LIMIT * 10 });
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs?limit=${MAX_LOG_LIMIT}`);

    calls.length = 0;
    respondWith({ data: [], nextCursor: null });
    await getMyLogs();
    // No `limit` at all: the endpoint's DEFAULT_LOG_LIMIT applies rather than a client guess.
    expect(lastCall().url).toBe(`${ME_API_BASE}/logs`);
    expect(DEFAULT_LOG_LIMIT).toBeLessThan(MAX_LOG_LIMIT);
  });
});

/* -------------------------------------------------------------------------- */
/* C-CLIENT hardening: 403 copy, cancellation, scope and sensitive data       */
/* -------------------------------------------------------------------------- */

describe('C-CLIENT hardening: 403 copy, cancellation, scope and sensitive data', () => {
  it('translates a 403 the same way for every member call, never as an expiry', async () => {
    // Acceptance 3 is about *every* member call, not just the one the panel happens to render
    // first: a 403 on a mutation that kept the server's `forbidden` token would show an operator
    // an API word, and a 403 mistaken for an expiry would open the sign-in dialog for a
    // signed-in member who only lacks the admin role.
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    const forbiddenCalls: readonly (readonly [string, () => Promise<unknown>])[] = [
      ['getMyUsage', () => getMyUsage('7d')],
      ['getMyLogs', () => getMyLogs({ status: 200 })],
      ['getMyModels', () => getMyModels()],
      ['listMySessions', () => listMySessions()],
      ['revokeMySession', () => revokeMySession('sess-1')],
    ];

    for (const [name, call] of forbiddenCalls) {
      calls.length = 0;
      respondWith({ error: { message: 'forbidden' } }, 403);
      const failure = await call().catch((error: unknown) => error);
      expect(failure, `${name} must fail with ApiError`).toBeInstanceOf(ApiError);
      expect((failure as ApiError).status, name).toBe(403);
      expect((failure as ApiError).kind, name).toBe('http');
      expect((failure as ApiError).message, name).toBe('forbidden');
      expect(describeApiFailure(failure), name).toBe(ADMIN_REQUIRED_MESSAGE);
    }
    expect(expired).not.toHaveBeenCalled();
  });

  it('lets an abort raised mid-flight through untouched and silent', async () => {
    // The panel cancels a superseded query with an AbortSignal (filter change, unmount). The
    // abort is not a failure: it must not become an `ApiError`, and above all it must not be
    // announced as an expired session - that would sign the member out on a keystroke.
    const expired = vi.fn();
    subscribeSessionExpired(expired);
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
          }),
      ),
    );

    const pending = listMySessions(controller.signal).catch((error: unknown) => error);
    controller.abort();
    const failure = await pending;
    expect(isAbortError(failure)).toBe(true);
    expect(failure).not.toBeInstanceOf(ApiError);
    expect(expired).not.toHaveBeenCalled();
  });

  it('sends nothing but the five contract parameter names', async () => {
    // C-ME-API scopes every row by the session, never by the query. This asserts the other half
    // of that promise: even a caller that smuggles an owner/key/actor field into the query object
    // (a cast, a spread from a URL parser, a future refactor) cannot turn it into a parameter the
    // endpoint might read. The URL carries exactly `limit`/`cursor`/`status`/`model`.
    respondWith({ data: [], nextCursor: null });
    const smuggled = {
      limit: 25,
      cursor: '1700000000000|log-1',
      status: 200,
      model: 'claude-sonnet-4-5',
      apiKeyId: 'someone-elses-key',
      apiKeyIds: ['key-1', 'key-2'],
      ownerUserId: 'user-2',
      userId: 'user-2',
      actor: 'admin',
      range: '30d',
    } as unknown as MyLogsQuery;

    await getMyLogs(smuggled);
    const url = new URL(lastCall().url, BASE_URL);
    expect([...url.searchParams.keys()].sort()).toEqual(['cursor', 'limit', 'model', 'status']);
    for (const forbidden of ['apiKeyId', 'apiKeyIds', 'ownerUserId', 'userId', 'actor', 'range']) {
      expect(url.searchParams.has(forbidden), `${forbidden} must not reach the URL`).toBe(false);
    }
    expect(lastCall().url).not.toMatch(/aragon_session|bearer|token=/i);
  });

  it('keeps every member call under /api/me and never on the admin or relay surface', async () => {
    // API-versioning guard: `/api/v1/**` is the client-key relay, `/api/admin/**` needs the admin
    // role. A member call that drifted onto either would 401/403 for a signed-in member and read
    // as "your session expired" in the panel.
    const surface: readonly (readonly [string, () => Promise<unknown>, unknown])[] = [
      ['getMyUsage', () => getMyUsage('24h'), { data: STATS_PAYLOAD }],
      ['getMyLogs', () => getMyLogs(), { data: [], nextCursor: null }],
      ['getMyModels', () => getMyModels(), { data: [] }],
      ['listMySessions', () => listMySessions(), { data: [] }],
      ['revokeMySession', () => revokeMySession('sess-1'), { data: { ok: true } }],
    ];

    for (const [name, call, body] of surface) {
      calls.length = 0;
      respondWith(body);
      await call();
      const url = new URL(lastCall().url, BASE_URL);
      expect(url.pathname.startsWith(`${ME_API_BASE}/`), `${name} -> ${url.pathname}`).toBe(true);
      expect(url.pathname, name).not.toMatch(/^\/api\/(admin|v1|auth)\//);
      // The console never mints a credential of its own: the browser attaches the cookie and the
      // server answers with data, so `accept` is the whole request header set.
      expect(Object.keys(headersOf(lastCall())), name).toEqual(['accept']);
    }
  });

  it('raises one expiry per failed call and lets the shell watcher collapse the storm', async () => {
    // A member page mounts four queries at once; when the session is gone all four answer 401.
    // The transport must report each one (it is the only place the status is seen), while the
    // shell's one-shot watcher opens the dialog exactly once instead of four times.
    const published = vi.fn();
    subscribeSessionExpired(published);
    const redirected = vi.fn();
    watchSessionExpiry(redirected);

    respondWith({ error: { message: 'unauthorized' } }, 401);
    const failures = await Promise.all([
      getMyUsage('7d').catch((error: unknown) => error),
      getMyLogs().catch((error: unknown) => error),
      getMyModels().catch((error: unknown) => error),
      listMySessions().catch((error: unknown) => error),
    ]);

    expect(failures.every((failure) => failure instanceof ApiError)).toBe(true);
    expect(failures.map((failure) => (failure as ApiError).status)).toEqual([401, 401, 401, 401]);
    expect(published).toHaveBeenCalledTimes(failures.length);
    expect(redirected).toHaveBeenCalledTimes(1);
  });

  it('stops pagination when the cursor drifted to a non-string', async () => {
    // A `nextCursor` that is not a non-empty string must end the walk: continuing on `42` would
    // send a cursor the endpoint rejects and turn "no more rows" into a 400 the panel cannot fix.
    for (const nextCursor of [42, { cursor: 'x' }, true, '', '   ', null]) {
      respondWith({ data: [LOG_ROW], nextCursor });
      await expect(getMyLogs()).resolves.toMatchObject({ nextCursor: null });
    }
  });

  it('keeps every counter integral so a token total is never a float', async () => {
    // Usage counters are measurements, never fractions: a drifted float must be truncated before
    // it reaches a chart or a KPI, otherwise the panel prints 3.9000000000000004 tokens.
    respondWith({
      data: [{ ...LOG_ROW, latencyMs: 12.75, inputTokens: 3.9, outputTokens: 7.0001 }],
    });
    const [row] = (await getMyLogs()).data;
    expect(row).toMatchObject({ latencyMs: 12, inputTokens: 3, outputTokens: 7 });
    for (const counter of [row?.latencyMs, row?.inputTokens, row?.outputTokens]) {
      expect(Number.isInteger(counter)).toBe(true);
    }
  });

  it('forwards the abort signal on the usage call as well', async () => {
    // The dashboard swaps windows as fast as the member clicks; the superseded `24h` chart must be
    // cancellable too. Every other member call pinned this already - this closes the one gap.
    const controller = new AbortController();
    respondWith({ data: STATS_PAYLOAD });
    await getMyUsage('24h', controller.signal);
    expect(lastCall().init?.signal).toBe(controller.signal);
  });

  it('cannot be walked out of /api/me/sessions by a device id', async () => {
    // The id comes from the server, but a panel may be handed one from a URL or a stale table row.
    // `encodeURIComponent` is the whole defence: without it `../admin/users/1` would address the
    // administrator surface with the member's cookie attached.
    respondWith({ error: { message: 'session not found' } }, 404);
    await revokeMySession('../../admin/users/1').catch(() => undefined);
    const path = new URL(lastCall().url, BASE_URL).pathname;
    // One segment, never a path: the slashes inside the id are percent-encoded, so the request
    // cannot address a different route no matter what the id says.
    expect(path.startsWith(`${ME_API_BASE}/sessions/`)).toBe(true);
    const segment = path.slice(`${ME_API_BASE}/sessions/`.length);
    expect(segment).not.toContain('/');
    expect(segment).toBe(encodeURIComponent('../../admin/users/1'));
    expect(path).not.toContain('../');
  });
});

/* -------------------------------------------------------------------------- */
/* C-CLIENT boundary: budgets and credential hygiene on the real handlers      */
/* -------------------------------------------------------------------------- */

describe('C-CLIENT boundary: budgets and credential hygiene on the real handlers', () => {
  let harness: MeHarness;

  beforeEach(() => {
    prepareGatewayEnv();
    harness = installMeHarness();
    vi.stubGlobal('fetch', harness.fetch);
  });

  afterEach(() => {
    harness.reset();
  });

  it('matches the endpoint model budget exactly, character for character', async () => {
    const member = seedMember('budget-model');
    const keyId = seedKey(member, 'budget-key');
    const atLimit = 'm'.repeat(MAX_MODEL_FILTER_LENGTH);
    const row = seedRelayRow(keyId, { model: atLimit });
    signInHarness(harness, member, 'budget-laptop');

    // The client owns no cap: the longest legal model name is matchable instead of being
    // rewritten into a filter no stored row can satisfy (an empty table with no error).
    expect((await getMyLogs({ model: atLimit })).data.map((entry) => entry.id)).toEqual([row]);
    expect(harness.calls.at(-1)?.path).toBe(`/api/me/logs?model=${atLimit}`);

    // One character past the budget is the endpoint's own 400, forwarded untruncated.
    const over = await getMyLogs({ model: `${atLimit}x` }).catch((error: unknown) => error);
    expect(over).toBeInstanceOf(ApiError);
    expect((over as ApiError).status).toBe(400);
    expect((over as ApiError).message).toBe(
      `model must be at most ${MAX_MODEL_FILTER_LENGTH} characters`,
    );
  });

  it('returns only the published device fields and never a credential', async () => {
    const member = seedMember('sensitive-devices');
    const session = createSession(member.id, { userAgent: 'laptop' });
    harness.setCookie(session.token);

    const sessions = await listMySessions();
    expect(sessions).toHaveLength(1);
    // The normaliser projects the documented DTO, so a field the handler added later cannot
    // reach a panel's table by accident.
    expect(Object.keys(sessions[0] ?? {}).sort()).toEqual([
      'createdAt',
      'current',
      'expiresAt',
      'id',
      'ip',
      'lastSeenAt',
      'userAgent',
    ]);

    // Read the wire itself: the answer carries session ids only - never the token or its hash.
    const response = await meSessionsRoute.GET(
      new Request(`${BASE_URL}/api/me/sessions`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
      }),
    );
    expect(response.status).toBe(200);
    const wire = await response.text();
    expect(wire).not.toContain(session.token);
    expect(wire).not.toMatch(/tokenhash|token_hash|secret|password/i);
  });
});

/* -------------------------------------------------------------------------- */
/* C-CLIENT verification: scope, windows and keyset races on the real handlers */
/* -------------------------------------------------------------------------- */

/**
 * The tests below were added by the QA pass on this work package. They cover the parts of
 * C-ME-API / C-CLIENT the shipped suite left open, all of them on the seam between the two
 * work packages (`console-client` calling `member-api`):
 *
 *  - the scope is the caller's own key ids *whatever the role is*, and an account with no key
 *    gets zeros instead of the instance totals - a leak here is a data breach, not a wrong chart;
 *  - the window the client sends is the window the endpoint aggregates (the two vocabularies are
 *    separate copies on purpose), so a legal range must change the series length;
 *  - a keyset walk survives a write landing between two pages (no repeat, no skipped row), which
 *    is the concurrency case a "load more" button meets every time;
 *  - a cursor full of URL metacharacters travels as exactly one parameter;
 *  - a device id that tries to walk out of `/api/me/sessions/` stays a 404 inside the scope;
 *  - a session that dies mid-walk surfaces one expiry signal, not a silently truncated list.
 */
describe('C-CLIENT verification: member scope, windows and keyset races', () => {
  let harness: MeHarness;

  beforeEach(() => {
    prepareGatewayEnv();
    harness = installMeHarness();
    vi.stubGlobal('fetch', harness.fetch);
  });

  afterEach(() => {
    harness.reset();
  });

  function seedAdmin(username: string): UserPublic {
    return createUser({
      username,
      password: BOUNDARY_MEMBER_PASSWORD,
      role: 'admin',
      displayName: 'Boundary Admin',
    });
  }

  /** An admin-owned key needs the explicit owner: an admin may also mint system-level keys. */
  function seedAdminKey(admin: UserPublic, name: string): string {
    return createApiKeyForActor(name, { userId: admin.id, role: 'admin' }, newId(), {
      ownerUserId: admin.id,
    }).public.id;
  }

  it('scopes an administrator to its own keys, exactly like a member', async () => {
    // C-ME-API: the scope is `api_key_id IN (<the caller's keys>)` - never "admin sees all".
    // The instance-wide view is `/api/admin/stats`, a different surface with a different guard.
    const admin = seedAdmin('scope-admin');
    const member = seedMember('scope-admin-victim');
    seedRelayRow(seedKey(member, 'victim-key'), { inputTokens: 5, createdAt: Date.now() - 2_000 });
    const adminRow = seedRelayRow(seedAdminKey(admin, 'admin-key'), {
      inputTokens: 7,
      createdAt: Date.now() - 1_000,
    });
    signInHarness(harness, admin, 'admin-laptop');

    const usage = await getMyUsage('24h');
    expect(usage.totals.requests).toBe(1);
    expect(usage.totals.inputTokens).toBe(7);

    const logs = await getMyLogs({ limit: 200 });
    expect(logs.data.map((row) => row.id)).toEqual([adminRow]);
  });

  it('answers an account without keys with zeros, never with the instance totals', async () => {
    // `listApiKeyIdsForOwner` returns `[]` for a fresh account, and the scope helper turns an empty
    // scope into `1 = 0`. If that degraded into "no filter" the member would read every account's
    // traffic - so the empty account is the most valuable isolation case in the suite.
    const member = seedMember('no-keys-member');
    const other = seedMember('has-keys-member');
    seedRelayRow(seedKey(other, 'foreign-traffic'), { inputTokens: 42, status: 500 });
    signInHarness(harness, member, 'no-keys-laptop');

    const usage = await getMyUsage('7d');
    expect(usage.totals.requests).toBe(0);
    expect(usage.totals.inputTokens).toBe(0);
    expect(usage.totals.outputTokens).toBe(0);
    expect(usage.byKey).toEqual([]);
    expect(usage.byModel).toEqual([]);
    expect((await getMyLogs()).data).toEqual([]);
    expect(await getMyModels()).toEqual([]);
  });

  it('never names another account key in the usage breakdown', async () => {
    const member = seedMember('bykey-self');
    const other = seedMember('bykey-other');
    const ownKeyId = seedKey(member, 'self-labelled-key');
    const foreignKeyId = seedKey(other, 'foreign-labelled-key');
    seedRelayRow(ownKeyId, { createdAt: Date.now() - 2_000 });
    seedRelayRow(foreignKeyId, { createdAt: Date.now() - 1_000 });
    signInHarness(harness, member, 'bykey-laptop');

    const usage = await getMyUsage('24h');
    expect(usage.byKey.map((entry) => entry.apiKeyId)).toEqual([ownKeyId]);
    const wire = JSON.stringify(usage);
    expect(wire).not.toContain(foreignKeyId);
    expect(wire).not.toContain('foreign-labelled-key');
  });

  it('sends the window it will be aggregated over, and falls back like the server does', async () => {
    // The console keeps its own `STATS_RANGES` copy (it must not import `src/lib`), so the only
    // proof the two vocabularies still match is that a legal range reaches the handler and changes
    // the payload, and that an illegal one ends up on `7d` on both sides.
    const member = seedMember('window-agreement');
    signInHarness(harness, member, 'window-laptop');

    const day = await getMyUsage('24h');
    expect(harness.calls.at(-1)?.path).toBe('/api/me/usage?range=24h');
    expect(day.range).toBe('24h');

    const month = await getMyUsage('30d');
    expect(harness.calls.at(-1)?.path).toBe('/api/me/usage?range=30d');
    expect(month.range).toBe('30d');
    // A denser window really was aggregated: the series is one bucket per hour vs per day.
    expect(month.series.length).toBeGreaterThan(day.series.length);

    const stale = await getMyUsage('90d' as never);
    expect(harness.calls.at(-1)?.path).toBe('/api/me/usage?range=7d');
    expect(stale.range).toBe('7d');
  });

  it('walks a keyset page without repeating or skipping rows when a write lands between pages', async () => {
    const member = seedMember('cursor-race-write');
    const keyId = seedKey(member, 'cursor-race-key');
    const base = Date.now() - 600_000;
    const ordered = [0, 1, 2].map((index) =>
      seedRelayRow(keyId, { createdAt: base + index * 1_000, model: `race-model-${index}` }),
    );
    signInHarness(harness, member, 'race-laptop');

    const first = await getMyLogs({ limit: 2 });
    expect(first.data.map((row) => row.id)).toEqual([ordered[2], ordered[1]]);
    expect(first.nextCursor).not.toBeNull();

    // A brand-new write is the row a member generates by using the gateway while paging. It sorts
    // before everything already read, so it must not appear on the second page - and it must not
    // push an unread row out either.
    const inserted = seedRelayRow(keyId, { createdAt: Date.now() - 1_000 });

    const second = await getMyLogs({ limit: 2, cursor: first.nextCursor });
    expect(second.data.map((row) => row.id)).toEqual([ordered[0]]);
    expect(second.nextCursor).toBeNull();

    const collected = [...first.data, ...second.data].map((row) => row.id);
    expect(new Set(collected).size).toBe(collected.length);
    expect(collected).toEqual([ordered[2], ordered[1], ordered[0]]);
    expect(collected).not.toContain(inserted);
  });

  it('carries a cursor full of URL metacharacters as exactly one parameter', async () => {
    // `<created_at>|<id>` already needs the pipe encoded; a cursor that also contains `&`, `=` and
    // `+` would split the query string or turn into a space if it were interpolated by hand.
    const member = seedMember('cursor-encoding');
    seedKey(member, 'cursor-encoding-key');
    signInHarness(harness, member, 'encoding-laptop');

    const hostile = '1700000000000|a&b=c+d';
    const page = await getMyLogs({ cursor: hostile });
    const path = harness.calls.at(-1)?.path ?? '';
    const url = new URL(path, BASE_URL);
    expect(url.pathname).toBe('/api/me/logs');
    expect(url.searchParams.getAll('cursor')).toEqual([hostile]);
    expect(url.searchParams.has('b')).toBe(false);
    // The handler parsed it as a real cursor (an empty page), not as a malformed one (a 400).
    expect(page).toEqual({ data: [], nextCursor: null });
  });

  it('marks exactly one live device as current and sorts nothing else on its own', async () => {
    const member = seedMember('current-device-flag');
    const currentId = signInHarness(harness, member, 'this-browser');
    createSession(member.id, { userAgent: 'other-browser' });

    const sessions = await listMySessions();
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.current).map((session) => session.id)).toEqual([
      currentId,
    ]);
  });

  it('accepts the 200-row ceiling and leaves the default to the server', async () => {
    const member = seedMember('limit-ceiling');
    const keyId = seedKey(member, 'limit-key');
    for (let index = 0; index < 3; index += 1) {
      seedRelayRow(keyId, { createdAt: Date.now() - (10 - index) * 1_000 });
    }
    signInHarness(harness, member, 'limit-laptop');

    const atCeiling = await getMyLogs({ limit: 200 });
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs?limit=200');
    expect(atCeiling.data).toHaveLength(3);

    const byDefault = await getMyLogs();
    expect(harness.calls.at(-1)?.path).toBe('/api/me/logs');
    expect(byDefault.data).toHaveLength(3);
  });

  it('reports an expiry when the session dies between two pages instead of ending the list', async () => {
    const member = seedMember('mid-walk-expiry');
    const keyId = seedKey(member, 'mid-walk-key');
    for (let index = 0; index < 3; index += 1) {
      seedRelayRow(keyId, { createdAt: Date.now() - (10 - index) * 1_000 });
    }
    const currentId = signInHarness(harness, member, 'walk-laptop');
    const expired = vi.fn();
    subscribeSessionExpired(expired);

    const first = await getMyLogs({ limit: 2 });
    expect(first.data).toHaveLength(2);

    // The member signs this very device out from another tab - the classic race for "load more".
    await expect(revokeMySession(currentId)).resolves.toBeUndefined();

    const failure = await getMyLogs({ limit: 2, cursor: first.nextCursor }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(401);
    expect((failure as ApiError).message).toBe(SESSION_EXPIRED_MESSAGE);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('refuses a device id that tries to walk out of the sessions scope', async () => {
    const member = seedMember('path-traversal');
    signInHarness(harness, member, 'traversal-laptop');

    const failure = await revokeMySession('../../admin/users/1').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
    expect((failure as ApiError).message).toBe('session not found');
    const path = harness.calls.at(-1)?.path ?? '';
    expect(path.startsWith('/api/me/sessions/')).toBe(true);
    expect(path).not.toContain('/api/admin/');
    // The account is still signed in: a refused traversal is not a silent revocation of itself.
    expect((await listMySessions()).map((session) => session.id)).toHaveLength(1);
  });
});
