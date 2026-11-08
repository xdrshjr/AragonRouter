import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import {
  CredentialScopeChangedError,
  FILTER_SCOPE_MAX,
  PROVIDER_CREDENTIALS_MAX,
  getCredential,
  importCredentials,
  listCredentialEvents,
  listCredentialIds,
  listCredentials,
  runBulkAction,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool, poolKeys } from './fixtures';

beforeEach(() => {
  prepareTestEnv();
});

function breakKeys(ids: string[]): void {
  ids.forEach((id) => execute("UPDATE provider_credentials SET health = 'invalid' WHERE id = ?", [id]));
}

describe('listCredentialIds', () => {
  it('returns every id matching the filter, in priority order', () => {
    const { provider, ids } = makePool({ keyCount: 6 });
    breakKeys([ids[1] as string, ids[4] as string]);
    expect(listCredentialIds(provider.id, { status: 'problem' })).toEqual({
      ids: [ids[1], ids[4]],
      total: 2,
      truncated: false,
    });
    expect(listCredentialIds(provider.id, { search: 'Key 3' }).ids).toEqual([ids[2]]);
    expect(listCredentialIds(provider.id).total).toBe(6);
    expect(() => listCredentialIds(provider.id, { status: 'bogus' })).toThrow(/status must be/);
  });

  it('holds a whole full pool within the scope cap', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const filler = poolKeys(PROVIDER_CREDENTIALS_MAX, 'sk-fill');
    for (let start = 0; start < filler.length; start += 1000) {
      importCredentials(provider.id, { keys: filler.slice(start, start + 1000) });
    }
    expect(PROVIDER_CREDENTIALS_MAX).toBeLessThanOrEqual(FILTER_SCOPE_MAX);
    const scope = listCredentialIds(provider.id);
    expect(scope).toMatchObject({ total: PROVIDER_CREDENTIALS_MAX, truncated: false });
    expect(scope.ids).toHaveLength(PROVIDER_CREDENTIALS_MAX);
  });
});

describe('runBulkAction with a filter', () => {
  it('acts on the filter exactly as on the same ids', () => {
    const a = makePool({ keyCount: 5, name: 'a' });
    const b = makePool({ keyCount: 5, name: 'b', keys: poolKeys(5, 'sk-other') });
    for (const pool of [a, b]) breakKeys([pool.ids[0] as string, pool.ids[3] as string]);
    runBulkAction(a.provider.id, { action: 'disable', filter: { status: 'problem' }, expectedTotal: 2 });
    runBulkAction(b.provider.id, { action: 'disable', ids: [b.ids[0], b.ids[3]] });
    const enabledOf = (pool: typeof a) =>
      listCredentials(pool.provider.id, { limit: 50 }).data.map((c) => c.enabled);
    expect(enabledOf(a)).toEqual(enabledOf(b));
    expect(enabledOf(a)).toEqual([false, true, true, false, true]);
  });

  it('refuses both scopes, neither scope and a filter without the confirmed count', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    const bad = (request: Parameters<typeof runBulkAction>[1]) =>
      expect(() => runBulkAction(provider.id, request)).toThrow(/exactly one of ids or filter|expectedTotal/);
    bad({ action: 'disable', ids, filter: { status: 'all' }, expectedTotal: 2 });
    bad({ action: 'disable' });
    bad({ action: 'disable', filter: { status: 'all' } });
    bad({ action: 'disable', ids, expectedTotal: 2 });
    expect(() =>
      runBulkAction(provider.id, { action: 'disable', filter: { status: 'nope' }, expectedTotal: 0 }),
    ).toThrow(/status must be/);
    expect(() => runBulkAction(provider.id, { action: 'explode', ids })).toThrow(/action must be/);
  });

  it('changes nothing and reports the real count when the pool moved since confirmation', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    breakKeys([ids[0] as string, ids[1] as string]);
    const eventsBefore = listCredentialEvents({ providerId: provider.id }).data.length;
    let caught: unknown;
    try {
      // The operator confirmed 2 problem keys; a third broke in the meantime.
      breakKeys([ids[2] as string]);
      runBulkAction(provider.id, { action: 'delete', filter: { status: 'problem' }, expectedTotal: 2 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CredentialScopeChangedError);
    expect((caught as CredentialScopeChangedError).actual).toBe(3);
    expect(listCredentials(provider.id).total).toBe(4);
    expect(listCredentialEvents({ providerId: provider.id }).data).toHaveLength(eventsBefore);
  });

  it('sets and clears an expiry in bulk, and rejects a missing or past date', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    const done = runBulkAction(provider.id, { action: 'set-expiry', ids, expiresAt: '2099-01-01' });
    expect(done.affected).toBe(3);
    expect(getCredential(provider.id, ids[0] as string)).toMatchObject({ expiry: 'ok' });
    runBulkAction(provider.id, { action: 'clear-expiry', ids: [ids[0]] });
    expect(getCredential(provider.id, ids[0] as string)?.expiresAt).toBeNull();
    expect(() => runBulkAction(provider.id, { action: 'set-expiry', ids })).toThrow(/expiresAt/);
    expect(() =>
      runBulkAction(provider.id, { action: 'set-expiry', ids, expiresAt: '2001-01-01' }),
    ).toThrow(/future/);
  });

  it('deletes the failed filter and keeps the rate-limited keys', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    execute("UPDATE provider_credentials SET health = 'invalid' WHERE id = ?", [ids[0] as string]);
    execute("UPDATE provider_credentials SET health = 'error' WHERE id = ?", [ids[1] as string]);
    execute("UPDATE provider_credentials SET health = 'rate_limited' WHERE id = ?", [
      ids[2] as string,
    ]);
    const scope = listCredentialIds(provider.id, { status: 'failed' });
    expect(scope.ids).toEqual([ids[0], ids[1]]);
    expect(scope.breakdown).toEqual({ invalid: 1, exhausted: 0, error: 1 });

    const result = runBulkAction(provider.id, {
      action: 'delete',
      filter: { status: 'failed' },
      expectedTotal: scope.total,
    });
    expect(result).toMatchObject({ affected: 2, missing: [] });
    expect(result.batchId).toEqual(expect.any(String));
    expect(listCredentials(provider.id).data.map((row) => row.id)).toEqual([ids[2], ids[3]]);
  });

  it('re-enabling clears the patrol streak so a second chance is a real one', () => {
    const { provider, ids } = makePool({ keyCount: 1 });
    execute('UPDATE provider_credentials SET enabled = 0, patrol_invalid_streak = 3 WHERE id = ?', [ids[0] as string]);
    runBulkAction(provider.id, { action: 'enable', ids });
    const row = queryOne<{ patrol_invalid_streak: number; enabled: number }>(
      'SELECT patrol_invalid_streak, enabled FROM provider_credentials WHERE id = ?',
      [ids[0] as string],
    );
    expect(row).toMatchObject({ patrol_invalid_streak: 0, enabled: 1 });
  });
});
