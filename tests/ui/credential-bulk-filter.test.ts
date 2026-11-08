import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  bulkCredentials,
  deleteCredential,
  exportCredentialsCsv,
  isScopeChanged,
  listCredentialEvents,
  listCredentialIds,
  parseContentDispositionFilename,
  requestBlob,
  runPatrol,
} from '@/components/console/api';
import { describeScopeChanged } from '@/components/console/credential-copy';
import {
  INITIAL_POOL_STATE,
  reducePool,
  type PoolListState,
} from '@/components/console/providers/credential-pool-state';
import { applyBulk, bulkScopeOf } from '@/components/console/providers/use-credential-actions';
import { isConfirmTextMatch } from '@/components/ui/Modal';
import {
  resetSessionExpiredListeners,
  subscribeSessionExpired,
} from '@/components/console/session-expiry';
import type { CredentialPublic } from '@/components/console/types';

/**
 * "Select all N matching" (AC2-11, console half): the wire shape of a filter-scoped bulk
 * request, the typed 409, and the rule that decides when a selection counts as a filter.
 */

interface Recorded {
  url: string;
  init: RequestInit | undefined;
}

const calls: Recorded[] = [];

function respond(body: unknown, status = 200, headers: Record<string, string> = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      return new Response(status === 204 ? null : text, { status, headers });
    }),
  );
}

function sentBody(index = 0): Record<string, unknown> {
  return JSON.parse(String(calls[index]?.init?.body)) as Record<string, unknown>;
}

beforeEach(() => {
  calls.length = 0;
  resetSessionExpiredListeners();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('bulk requests scoped by a filter', () => {
  it('sends ids as before, and a filter together with the count that was confirmed', async () => {
    respond({ data: { affected: 2, missing: [] } });
    await bulkCredentials('p1', 'disable', ['a', 'b']);
    expect(sentBody(0)).toEqual({ action: 'disable', ids: ['a', 'b'] });

    await bulkCredentials('p1', 'delete', {
      filter: { status: 'problem', search: 'team' },
      expectedTotal: 37,
    });
    expect(sentBody(1)).toEqual({
      action: 'delete',
      filter: { status: 'problem', search: 'team' },
      expectedTotal: 37,
    });
    expect(sentBody(1)).not.toHaveProperty('ids');
  });

  it('sends the expiry date with set-expiry', async () => {
    respond({ data: { affected: 3, missing: [] } });
    await bulkCredentials('p1', 'set-expiry', ['a'], { expiresAt: '2030-01-31' });
    expect(sentBody()).toEqual({ action: 'set-expiry', ids: ['a'], expiresAt: '2030-01-31' });
  });

  it('sends the failed filter with its confirmed count and reads the batch back', async () => {
    respond({ data: { affected: 25, missing: [], batchId: 'batch-failed' } });
    const result = await bulkCredentials('p1', 'delete', {
      filter: { status: 'failed', search: '' },
      expectedTotal: 25,
    });
    expect(sentBody()).toEqual({
      action: 'delete',
      filter: { status: 'failed', search: '' },
      expectedTotal: 25,
    });
    // The undo addresses this batch, so the id has to survive the response mapping.
    expect(result).toEqual({ affected: 25, missing: [], batchId: 'batch-failed' });
  });

  it('turns 409 scope_changed into a typed error that carries the new count', async () => {
    respond({ error: { message: 'the list changed', code: 'scope_changed', actual: 41 } }, 409);
    const error = await bulkCredentials('p1', 'delete', {
      filter: { status: 'all' },
      expectedTotal: 40,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(isScopeChanged(error)).toBe(true);
    expect((error as ApiError).actual).toBe(41);
    expect(isScopeChanged(new ApiError('conflict', 409))).toBe(false);
    expect(isScopeChanged(new Error('x'))).toBe(false);
  });

  it('tells the operator what changed and asks them to look again', () => {
    expect(describeScopeChanged(41)).toBe(
      'The list changed — 41 keys match now. Review the selection and try again.',
    );
    expect(describeScopeChanged(1)).toContain('1 key match');
    expect(describeScopeChanged(null)).toContain('The list changed');
  });

  it('applyBulk reports the changed list as a 409 with the new count in words', async () => {
    respond({ error: { message: 'x', code: 'scope_changed', actual: 12 } }, 409);
    const scope = { filter: { status: 'attention' as const }, expectedTotal: 10 };
    const error = await applyBulk('p1', 'delete', { ids: [], scope }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toContain('12 keys match now');
  });

  it('applyBulk splits plain ids into requests of at most 500', async () => {
    respond({ data: { affected: 500, missing: [] } });
    const ids = Array.from({ length: 1200 }, (_unused, index) => `k${index}`);
    const total = await applyBulk('p1', 'disable', { ids, scope: null });
    expect(calls).toHaveLength(3);
    expect(total.affected).toBe(1500);
  });
});

describe('when a selection counts as "the whole filter"', () => {
  const scope = { filter: { status: 'problem' as const, search: '' }, total: 30 };

  it('uses the filter only while the selection is still exactly what it matched', () => {
    expect(bulkScopeOf(scope, 30)).toEqual({ filter: scope.filter, expectedTotal: 30 });
    // One row was ticked off: a different set, so act on the ids that remain.
    expect(bulkScopeOf(scope, 29)).toBeNull();
    expect(bulkScopeOf(null, 30)).toBeNull();
  });
});

describe('the ids walk and the other pool endpoints', () => {
  it('reads the id scope and sends the filter as a query', async () => {
    respond({ data: { ids: ['a', 'b'], total: 2, truncated: false } });
    const scope = await listCredentialIds('p 1', { status: 'problem', search: 'x y' });
    expect(calls[0]?.url).toBe('/api/admin/providers/p%201/credentials/ids?search=x+y&status=problem');
    expect(scope).toEqual({ ids: ['a', 'b'], total: 2, truncated: false });
  });

  it('reads one key’s timeline with its cursor and kind', async () => {
    respond({
      data: [
        {
          id: 'e1',
          credentialId: 'c1',
          label: 'Key 001',
          kind: 'health_changed',
          fromHealth: 'ok',
          toHealth: 'invalid',
          status: 401,
          detail: 'x',
          actor: 'system:patrol',
          createdAt: '2025-06-01T00:00:00.000Z',
        },
      ],
      nextCursor: 'next',
    });
    const page = await listCredentialEvents('p1', {
      credentialId: 'c1',
      limit: 30,
      cursor: 'abc',
      kind: 'health_changed',
    });
    expect(calls[0]?.url).toBe(
      '/api/admin/providers/p1/credentials/c1/events?limit=30&cursor=abc&kind=health_changed',
    );
    expect(page.nextCursor).toBe('next');
    expect(page.data[0]).toMatchObject({ kind: 'health_changed', toHealth: 'invalid' });
  });

  it('runs the patrol with a bodyless POST and reads the summary', async () => {
    respond({ data: { summary: { checked: 10, ok: 8, failed: 2, inconclusive: 0, autoDisabled: 1 } } });
    const summary = await runPatrol('p1');
    expect(calls[0]?.url).toBe('/api/admin/providers/p1/patrol/run');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.init?.body).toBeUndefined();
    expect(summary).toMatchObject({ checked: 10, autoDisabled: 1 });
  });
});

describe('file download and plain requests through the one transport', () => {
  it('returns the bytes and the server’s file name', async () => {
    respond('label,maskedKey\r\nA,sk-a…9fQz', 200, {
      'content-disposition': 'attachment; filename="credentials-p1-20250601.csv"',
      'content-type': 'text/csv',
    });
    const file = await exportCredentialsCsv('p1', { status: 'enabled' });
    expect(calls[0]?.url).toBe('/api/admin/providers/p1/credentials/export?status=enabled');
    expect(file.filename).toBe('credentials-p1-20250601.csv');
    expect(await file.blob.text()).toContain('label,maskedKey');
  });

  it('parses a Content-Disposition name, quoted or not, and refuses nothing it cannot read', () => {
    expect(parseContentDispositionFilename('attachment; filename="a b.csv"')).toBe('a b.csv');
    expect(parseContentDispositionFilename('attachment; filename=plain.csv')).toBe('plain.csv');
    expect(parseContentDispositionFilename("attachment; filename*=UTF-8''x%20y.csv")).toBe('x y.csv');
    expect(parseContentDispositionFilename('attachment')).toBeNull();
    expect(parseContentDispositionFilename(null)).toBeNull();
  });

  it('treats a 401 on a download like any admin 401: the session-expiry signal', async () => {
    const heard: number[] = [];
    subscribeSessionExpired(() => heard.push(1));
    respond({ error: { message: 'unauthorized' } }, 401);
    await expect(requestBlob('/providers/p1/credentials/export')).rejects.toMatchObject({
      status: 401,
    });
    expect(heard).toHaveLength(1);
  });

  it('never passes keepalive: a delete is sent at once, not deferred', async () => {
    respond({ data: { id: 'c1', batchId: null } });
    const removed = await deleteCredential('p1', 'c1');
    expect(calls[0]?.init).not.toHaveProperty('keepalive');
    expect(removed).toEqual({ id: 'c1', batchId: null, restorableUntil: null });
    respond({ data: { affected: 1, missing: [], batchId: 'b1' } });
    const bulk = await bulkCredentials('p1', 'delete', ['a']);
    expect(calls.at(-1)?.init).not.toHaveProperty('keepalive');
    expect(bulk.batchId).toBe('b1');
  });
});

describe('typed confirmation guard', () => {
  it('enables the button only for the exact phrase', () => {
    expect(isConfirmTextMatch('', undefined)).toBe(true);
    expect(isConfirmTextMatch('DELETE 20', 'DELETE 20')).toBe(true);
    expect(isConfirmTextMatch('  DELETE 20  ', 'DELETE 20')).toBe(true);
    expect(isConfirmTextMatch('delete 20', 'DELETE 20')).toBe(false);
    expect(isConfirmTextMatch('DELETE 2', 'DELETE 20')).toBe(false);
    expect(isConfirmTextMatch('', 'DELETE 20')).toBe(false);
  });
});

function row(id: string, position: number): CredentialPublic {
  return {
    id,
    providerId: 'p1',
    label: id,
    maskedKey: '••••',
    enabled: true,
    health: 'ok',
    availability: 'available',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastStatus: null,
    lastError: null,
    lastCheckedAt: null,
    lastCheckLatencyMs: null,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    successCount: 0,
    failureCount: 0,
    position,
    note: null,
    expiresAt: null,
    expiry: 'none',
    rpmLimit: null,
    createdAt: null,
    updatedAt: null,
  };
}

const SUMMARY = { total: 5, enabled: 5, available: 5, cooling: 0, attention: 0, disabled: 0 };

describe('list state keeps its counts honest across deletes and undo', () => {
  function loaded(): PoolListState {
    return reducePool(INITIAL_POOL_STATE, {
      type: 'first-page-loaded',
      page: {
        data: [row('a', 0), row('b', 1), row('c', 2)],
        nextCursor: null,
        summary: SUMMARY,
        total: 5,
      },
    });
  }

  it('offers "Load more" from the gateway’s count when there is no cursor (sorted lists)', () => {
    const state = loaded();
    expect(state.hasMore).toBe(true);
    expect(state.consumed).toBe(3);
    const more = reducePool(state, {
      type: 'more-loaded',
      page: { data: [row('d', 3), row('e', 4)], nextCursor: null, summary: SUMMARY, total: 5 },
    });
    expect(more.hasMore).toBe(false);
    expect(more.items).toHaveLength(5);
  });

  it('lowers the offset and the total with a local delete, and puts both back on undo', () => {
    const state = reducePool(loaded(), { type: 'removed', ids: new Set(['b']) });
    expect(state).toMatchObject({ total: 4, consumed: 2, hasMore: true });
    const undone = reducePool(state, { type: 'restored', credentials: [row('b', 1)] });
    expect(undone.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(undone).toMatchObject({ total: 5, consumed: 3 });
  });

  it('restoring a row that is already there changes nothing', () => {
    const state = loaded();
    const again = reducePool(state, { type: 'restored', credentials: [row('a', 0)] });
    expect(again.items).toHaveLength(3);
    expect(again.total).toBe(5);
  });
});
