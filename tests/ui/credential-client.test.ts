import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_API_BASE,
  ApiError,
  buildCredentialsQuery,
  bulkCredentials,
  createCredential,
  deleteCredential,
  getCredential,
  importCredentials,
  listCredentials,
  testCredential,
  updateCredential,
} from '@/components/console/api';
import {
  normalizeCredential,
  normalizeImportReport,
  normalizeProbeResult,
} from '@/components/console/api/credentials';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
} from '@/components/console/session-expiry';

/**
 * Contract tests for the key-pool client: the URLs and bodies it sends, the way it reads
 * an answer (strictly for ids, leniently for everything else) and the 401 policy it
 * inherits from the shared transport.
 */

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
      return new Response(status === 204 ? null : text, { status });
    }),
  );
}

const ROW = {
  id: 'cred-1',
  providerId: 'prov-1',
  label: 'Key 003',
  maskedKey: 'sk-a…9fQz',
  enabled: true,
  health: 'ok',
  availability: 'available',
  cooldownUntil: null,
  consecutiveFailures: 0,
  lastStatus: 200,
  lastError: null,
  lastCheckedAt: '2025-01-01T00:00:00.000Z',
  lastCheckLatencyMs: 182,
  lastUsedAt: '2025-01-01T00:00:00.000Z',
  lastSuccessAt: '2025-01-01T00:00:00.000Z',
  lastFailureAt: null,
  successCount: 120,
  failureCount: 3,
  position: 3,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const SUMMARY = { total: 312, enabled: 300, available: 280, cooling: 12, attention: 4, disabled: 12 };

beforeEach(() => {
  calls.length = 0;
  resetSessionExpiredListeners();
});

afterEach(() => {
  resetSessionExpiredListeners();
  vi.unstubAllGlobals();
});

describe('buildCredentialsQuery', () => {
  it('leaves out blank, default and absent values', () => {
    expect(buildCredentialsQuery()).toBe('');
    expect(buildCredentialsQuery({ search: '   ', status: 'all', cursor: null })).toBe('');
  });

  it('encodes search, status, limit and cursor', () => {
    const query = buildCredentialsQuery({
      search: ' team a&b ',
      status: 'problem',
      limit: 50,
      cursor: 'c|1',
    });
    const params = new URLSearchParams(query.slice(1));
    expect(params.get('search')).toBe('team a&b');
    expect(params.get('status')).toBe('problem');
    expect(params.get('limit')).toBe('50');
    expect(params.get('cursor')).toBe('c|1');
  });
});

describe('listCredentials', () => {
  it('requests the provider pool and returns rows, cursor and counters', async () => {
    respondWith({ data: [ROW], nextCursor: 'next', summary: SUMMARY });
    const page = await listCredentials('prov 1', { status: 'enabled', limit: 50 });
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov%201/credentials?status=enabled&limit=50`);
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(page.nextCursor).toBe('next');
    expect(page.summary).toEqual(SUMMARY);
    expect(page.data[0]).toMatchObject({ id: 'cred-1', label: 'Key 003', maskedKey: 'sk-a…9fQz' });
  });

  it('turns a missing summary into an empty pool rather than failing', async () => {
    respondWith({ data: [], nextCursor: null });
    const page = await listCredentials('prov-1');
    expect(page.summary).toEqual({ total: 0, enabled: 0, available: 0, cooling: 0, attention: 0, disabled: 0 });
    expect(page.nextCursor).toBeNull();
  });

  it('rejects a row without an id instead of rendering an unselectable line', async () => {
    respondWith({ data: [{ ...ROW, id: '  ' }], summary: SUMMARY });
    await expect(listCredentials('prov-1')).rejects.toMatchObject({ kind: 'protocol' });
  });
});

describe('normalizeCredential', () => {
  it('falls back to renderable values for drifted fields', () => {
    const row = normalizeCredential({
      id: 'x',
      label: '  ',
      health: 'something-new',
      successCount: -5,
      failureCount: 'many',
      lastStatus: -1,
      cooldownUntil: 1_800_000_000_000,
      position: -3,
    });
    expect(row.label).toBe('Untitled key');
    expect(row.health).toBe('unknown');
    expect(row.successCount).toBe(0);
    expect(row.failureCount).toBe(0);
    expect(row.lastStatus).toBeNull();
    expect(row.cooldownUntil).toBe(new Date(1_800_000_000_000).toISOString());
    expect(row.position).toBe(-3);
    expect(row.maskedKey).toBe('');
    expect(row.enabled).toBe(false);
  });

  it('derives availability when the server omits it', () => {
    expect(normalizeCredential({ id: 'a', enabled: false }).availability).toBe('disabled');
    expect(normalizeCredential({ id: 'a', enabled: true }).availability).toBe('available');
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(normalizeCredential({ id: 'a', enabled: true, cooldownUntil: future }).availability).toBe('cooling');
  });

  it('refuses a non-object', () => {
    expect(() => normalizeCredential(null)).toThrow(ApiError);
  });
});

describe('writes', () => {
  it('creates a key with POST and returns the masked row', async () => {
    respondWith({ data: ROW }, 201);
    const created = await createCredential('prov-1', { apiKey: 'sk-live-0123456789', label: 'Team' });
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov-1/credentials`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ apiKey: 'sk-live-0123456789', label: 'Team' });
    expect(JSON.stringify(created)).not.toContain('sk-live-0123456789');
  });

  it('reads, patches and deletes one key by id', async () => {
    respondWith({ data: ROW });
    await getCredential('prov-1', 'cred/1');
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov-1/credentials/cred%2F1`);
    await updateCredential('prov-1', 'cred-1', { enabled: false, resetHealth: true });
    expect(calls[1]?.init?.method).toBe('PATCH');
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ enabled: false, resetHealth: true });
    respondWith({ data: { id: 'cred-1', batchId: 'batch-9', restorableUntil: '2025-01-02T00:00:00.000Z' } });
    const removed = await deleteCredential('prov-1', 'cred-1');
    expect(removed).toEqual({
      id: 'cred-1',
      batchId: 'batch-9',
      restorableUntil: '2025-01-02T00:00:00.000Z',
    });
    expect(calls[2]?.init?.method).toBe('DELETE');
    // The transport no longer carries a keepalive option: a delete is not deferred.
    expect(calls[2]?.init).not.toHaveProperty('keepalive');
  });

  it('sends bulk actions as one POST and reads the counts', async () => {
    respondWith({ data: { affected: 2, missing: ['gone'] } });
    const result = await bulkCredentials('prov-1', 'reset-health', ['a', 'b', 'gone']);
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov-1/credentials/bulk`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ action: 'reset-health', ids: ['a', 'b', 'gone'] });
    expect(result).toEqual({ affected: 2, missing: ['gone'], batchId: null });
  });
});

describe('testCredential', () => {
  it('returns the refreshed row and the probe answer', async () => {
    respondWith({
      data: {
        credential: { ...ROW, health: 'invalid' },
        result: {
          ok: false,
          inconclusive: false,
          health: 'invalid',
          status: 401,
          latencyMs: 90,
          message: 'upstream rejected the key (401)',
          checkedAt: '2025-01-01T00:00:00.000Z',
        },
      },
    });
    const outcome = await testCredential('prov-1', 'cred-1');
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov-1/credentials/cred-1/test`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(outcome.credential.health).toBe('invalid');
    expect(outcome.result).toMatchObject({ ok: false, inconclusive: false, status: 401, latencyMs: 90 });
  });

  it('reads an inconclusive probe as neither ok nor a failure of the key', () => {
    const result = normalizeProbeResult({ ok: false, inconclusive: true, health: 'unknown', message: ' ' });
    expect(result).toMatchObject({ ok: false, inconclusive: true, health: 'unknown', status: null });
    expect(result.message).toMatch(/no message/);
  });

  it('fills in the two-leg fields an older server does not send (AC-13)', () => {
    const result = normalizeProbeResult({
      ok: true,
      inconclusive: false,
      health: 'ok',
      status: 200,
      latencyMs: 12,
      message: 'upstream reachable',
      checkedAt: '2025-01-01T00:00:00.000Z',
    });
    expect(result).toMatchObject({ decidedBy: 'models', legs: [] });
  });

  it('keeps both legs and drops a malformed one instead of throwing', () => {
    const result = normalizeProbeResult({
      ok: false,
      health: 'exhausted',
      decidedBy: 'inference',
      legs: [
        { name: 'models', attempted: true, ok: true, status: 200, message: 'reachable' },
        { name: 'inference', attempted: true, ok: false, status: 402, model: 'x', message: 'no credit left' },
        { name: 'nonsense', attempted: true },
        null,
      ],
    });
    expect(result.decidedBy).toBe('inference');
    expect(result.legs.map((leg) => leg.name)).toEqual(['models', 'inference']);
    expect(result.legs[1]).toMatchObject({ status: 402, model: 'x', latencyMs: null });
  });

  it('surfaces a 409 (a test is already running) as an ApiError with the server wording', async () => {
    respondWith({ error: { message: 'a test for this credential is already running' } }, 409);
    await expect(testCredential('prov-1', 'cred-1')).rejects.toMatchObject({
      status: 409,
      message: 'a test for this credential is already running',
    });
  });
});

describe('importCredentials', () => {
  it('posts the text with the dry-run flag and reads a report that has no key material', async () => {
    respondWith({
      data: {
        dryRun: true,
        totalLines: 6,
        blankLines: 1,
        commentLines: 1,
        candidates: 3,
        imported: 2,
        duplicateInFile: 1,
        alreadyInPool: 1,
        invalid: [{ line: 4, reason: 'contains whitespace' }, { line: 0, reason: 'bad' }],
        invalidTotal: 1,
        credentialIds: [],
      },
    });
    const report = await importCredentials('prov-1', { text: 'k1\nk2', dryRun: true, enabled: true });
    expect(calls[0]?.url).toBe(`${ADMIN_API_BASE}/providers/prov-1/credentials/import`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ text: 'k1\nk2', dryRun: true, enabled: true });
    expect(report).toMatchObject({ dryRun: true, candidates: 3, imported: 2, alreadyInPool: 1, invalidTotal: 1 });
    expect(report.invalid).toEqual([{ line: 4, reason: 'contains whitespace' }]);
  });

  it('never reports fewer invalid lines than it lists', () => {
    const report = normalizeImportReport({ invalid: [{ line: 1, reason: 'x' }, { line: 2, reason: 'y' }] });
    expect(report.invalidTotal).toBe(2);
    expect(report.credentialIds).toEqual([]);
  });
});

describe('session policy and transport boundary', () => {
  it('raises the session-expiry signal on a 401, like every admin call', async () => {
    let expired = 0;
    subscribeSessionExpired(() => {
      expired += 1;
    });
    respondWith({ error: { message: 'unauthorized' } }, 401);
    await expect(listCredentials('prov-1')).rejects.toMatchObject({ status: 401 });
    expect(expired).toBe(1);
  });

  it('keeps the one fetch call in transport.ts', () => {
    const src = fileURLToPath(new URL('../../src/components/console/api/', import.meta.url));
    const source = readFileSync(join(src, 'credentials.ts'), 'utf8');
    expect(source).not.toMatch(/\bfetch\(/);
    expect(source).toContain("from './transport'");
  });
});
