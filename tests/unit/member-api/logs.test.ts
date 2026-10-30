import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as logsRoute from '@/app/api/me/logs/route';
import { createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { closeDb } from '@/lib/db';
import { escapeLikePattern, insertRequestLog, listRequestLogs } from '@/lib/logs';
import type { RequestLogPublic, UserPublic } from '@/lib/types';
import {
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  sessionHeadersFor,
} from '../test-helpers';

/**
 * C-ME-API `GET /api/me/logs`.
 *
 * Pins the shipped behaviour of the member log endpoint: the shared envelopes, the
 * keyset pagination (no skipped or duplicated row across pages), every filter, the
 * input validation, the zero-leak rule between two accounts - and that the *unscoped*
 * `listRequestLogs()` call (the one `GET /api/admin/logs` and the pre-existing suite
 * make) is unchanged by the new scope option.
 */

const BASE = 'http://localhost';

function ownedKey(user: UserPublic, name: string): string {
  return createApiKeyForActor(name, { userId: user.id, role: 'member' }, newId()).public.id;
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
    ...overrides,
  });
}

async function listLogs(
  query: string,
  headers: Record<string, string>,
): Promise<Response> {
  return logsRoute.GET(jsonRequest(`${BASE}/api/me/logs${query}`, { method: 'GET', headers }));
}

interface LogsEnvelope {
  data: RequestLogPublic[];
  nextCursor?: string | null;
  error?: { message: string };
}

async function logsPayload(query: string, headers: Record<string, string>): Promise<LogsEnvelope> {
  const response = await listLogs(query, headers);
  expect(response.status).toBe(200);
  return readJson<LogsEnvelope>(response);
}

describe('C-ME-API GET /api/me/logs', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('answers a guest with the shared 401 envelope', async () => {
    const response = await listLogs('', {});
    expect(response.status).toBe(401);
    const payload = await readJson<LogsEnvelope>(response);
    expect(payload.error?.message).toBe('unauthorized');
    expect(payload.data).toBeUndefined();
  });

  it('walks the whole page sequence exactly once, newest first', async () => {
    const alice = createMemberUser('logs-alice');
    const key = ownedKey(alice, 'alice-key');
    const base = Date.now() - 100_000;
    const expected: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      expected.push(relayRow(key, { createdAt: base + index * 1_000, model: `model-${index}` }));
    }
    expected.reverse(); // created_at DESC

    const headers = sessionHeadersFor(alice.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const payload = await logsPayload(query, headers);
      expect(payload.data.length).toBeLessThanOrEqual(2);
      seen.push(...payload.data.map((row) => row.id));
      cursor = payload.nextCursor ?? null;
      if (!cursor) break;
    }

    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(5);
  });

  it('never returns another account row and never invents a nextCursor', async () => {
    const alice = createMemberUser('logs-alice-2');
    const bob = createMemberUser('logs-bob-2');
    const aliceKey = ownedKey(alice, 'alice-key-2');
    const bobKey = ownedKey(bob, 'bob-key-2');
    const aliceRow = relayRow(aliceKey, { model: 'shared-model' });
    const bobRow = relayRow(bobKey, { model: 'shared-model' });

    const payload = await logsPayload('?limit=200&model=shared-model', sessionHeadersFor(alice.id));
    expect(payload.data.map((row) => row.id)).toEqual([aliceRow]);
    expect(payload.nextCursor).toBeNull();
    expect(JSON.stringify(payload)).not.toContain(bobRow);
    expect(JSON.stringify(payload)).not.toContain(bobKey);

    // The unscoped library call still sees both rows: the scope lives in the option,
    // not in a global, so one account's request cannot narrow the admin listing.
    expect(listRequestLogs({ model: 'shared-model' }).data).toHaveLength(2);
  });

  it('applies the status and model filters, exact by default and loose on request', async () => {
    const gina = createMemberUser('logs-gina');
    const key = ownedKey(gina, 'gina-key');
    const ok = relayRow(key, {
      status: 200,
      model: 'claude-3-5-sonnet',
      createdAt: Date.now() - 5_000,
    });
    const failed = relayRow(key, {
      status: 503,
      model: 'claude-3-5-haiku',
      createdAt: Date.now() - 4_000,
    });
    const other = relayRow(key, { status: 200, model: 'gpt-4o', createdAt: Date.now() - 3_000 });
    const headers = sessionHeadersFor(gina.id);

    const byStatus = await logsPayload('?status=503', headers);
    expect(byStatus.data.map((row) => row.id)).toEqual([failed]);

    const byExactModel = await logsPayload('?model=claude-3-5-sonnet', headers);
    expect(byExactModel.data.map((row) => row.id)).toEqual([ok]);

    // Exact means exact: a prefix is not a match unless `modelMatch` asks for it.
    const partial = await logsPayload('?model=claude-3-5', headers);
    expect(partial.data).toEqual([]);

    const byPrefix = await logsPayload('?model=claude-3-5&modelMatch=prefix', headers);
    expect(byPrefix.data.map((row) => row.id)).toEqual([failed, ok]);

    const byContains = await logsPayload('?model=4o&modelMatch=contains', headers);
    expect(byContains.data.map((row) => row.id)).toEqual([other]);

    // LIKE wildcards in the term are literal, not wildcards.
    const wildcard = await logsPayload('?model=%&modelMatch=contains', headers);
    expect(wildcard.data).toEqual([]);
    expect(escapeLikePattern('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');

    const combined = await logsPayload('?status=200&model=claude-3-5-sonnet', headers);
    expect(combined.data.map((row) => row.id)).toEqual([ok]);
  });

  it('rejects malformed filters without touching the data', async () => {
    const hana = createMemberUser('logs-hana');
    const key = ownedKey(hana, 'hana-key');
    relayRow(key, { status: 200 });
    const headers = sessionHeadersFor(hana.id);

    for (const query of [
      '?cursor=garbage',
      '?status=abc',
      '?status=-1',
      '?status=200.5',
      `?model=${'m'.repeat(201)}`,
      '?model=claude&modelMatch=fuzzy',
    ]) {
      const response = await listLogs(query, headers);
      expect(response.status, query).toBe(400);
      const payload = await readJson<LogsEnvelope>(response);
      expect(payload.error?.message.length, query).toBeGreaterThan(0);
      expect(payload.data).toBeUndefined();
    }

    // A blank status is "no filter", not an error: the console sends `status=` when
    // the operator clears the field.
    const blank = await logsPayload('?status=%20&model=', headers);
    expect(blank.data).toHaveLength(1);
  });

  it('defaults to 50 rows, caps at 200 and ignores an unusable limit', async () => {
    const ivan = createMemberUser('logs-ivan');
    const key = ownedKey(ivan, 'ivan-key');
    const base = Date.now() - 500_000;
    for (let index = 0; index < 205; index += 1) {
      relayRow(key, { createdAt: base + index });
    }
    const headers = sessionHeadersFor(ivan.id);

    const huge = await logsPayload('?limit=99999', headers);
    expect(huge.data).toHaveLength(200);
    expect(huge.nextCursor).not.toBeNull();

    const defaults = await logsPayload('', headers);
    expect(defaults.data).toHaveLength(50);

    const unusable = await logsPayload('?limit=abc', headers);
    expect(unusable.data).toHaveLength(50);

    const zero = await logsPayload('?limit=0', headers);
    expect(zero.data).toHaveLength(50);
  });

  it('keeps the pre-scope listRequestLogs contract intact', () => {
    const jane = createMemberUser('logs-jane');
    const janeKey = ownedKey(jane, 'jane-key');
    const janeRow = relayRow(janeKey, { model: 'claude-3' });
    const systemRow = relayRow(null, { model: 'system-model' });

    const legacy = listRequestLogs();
    expect(legacy.data.map((row) => row.id).sort()).toEqual([janeRow, systemRow].sort());
    expect(legacy.nextCursor).toBeNull();

    // Absent scope === no filter; empty scope === matches nothing (never "all rows").
    expect(listRequestLogs({ apiKeyIds: undefined }).data).toHaveLength(2);
    expect(listRequestLogs({ apiKeyIds: null }).data).toHaveLength(2);
    expect(listRequestLogs({ apiKeyIds: [] }).data).toEqual([]);

    const scoped = listRequestLogs({ apiKeyIds: [janeKey] });
    expect(scoped.data.map((row) => row.id)).toEqual([janeRow]);
    // Duplicates in the scope set do not duplicate rows.
    expect(listRequestLogs({ apiKeyIds: [janeKey, janeKey] }).data).toHaveLength(1);
  });
});
