import { beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import type { CredentialFailureBreakdown, CredentialHealth } from '@/lib/types';
import {
  FAILED_HEALTH,
  listCredentialIds,
  listCredentials,
  runBulkAction,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

/**
 * `status=failed` - the filter the one-click cleanup deletes (AC-5 / AC-7).
 *
 * The filter is one SQL fragment shared by the listing, the id walk, the CSV export, the
 * count and the bulk resolver, so pinning it here pins all five. The two decisions that
 * matter: `rate_limited` is *not* failed (a 429 heals itself), and a dead key the patrol
 * switched off *is* failed (it is exactly what an operator wants gone).
 */

function setHealth(id: string, health: CredentialHealth): void {
  execute('UPDATE provider_credentials SET health = ? WHERE id = ?', [health, id]);
}

beforeEach(() => {
  prepareTestEnv();
});

describe('the failed filter', () => {
  it('matches invalid, exhausted and error - and nothing else', () => {
    const { provider, ids } = makePool({ keyCount: 6 });
    const healths: CredentialHealth[] = ['invalid', 'exhausted', 'error', 'rate_limited', 'ok', 'unknown'];
    healths.forEach((health, index) => setHealth(ids[index] as string, health));

    const failed = listCredentials(provider.id, { status: 'failed', limit: 50 });
    expect(failed.data.map((row) => row.id).sort()).toEqual(
      [ids[0], ids[1], ids[2]].sort(),
    );
    expect(failed.total).toBe(3);
    expect(failed.data.every((row) => FAILED_HEALTH.includes(row.health))).toBe(true);
  });

  it('keeps the rate-limited keys that `problem` lists', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    setHealth(ids[0] as string, 'rate_limited');
    setHealth(ids[1] as string, 'invalid');
    expect(listCredentials(provider.id, { status: 'problem', limit: 10 }).total).toBe(2);
    expect(listCredentials(provider.id, { status: 'failed', limit: 10 }).total).toBe(1);
  });

  it('includes a dead key the patrol switched off', () => {
    const { provider, ids } = makePool({ keyCount: 2 });
    execute('UPDATE provider_credentials SET health = ?, enabled = 0 WHERE id = ?', [
      'invalid',
      ids[0] as string,
    ]);
    const failed = listCredentials(provider.id, { status: 'failed', limit: 10 });
    expect(failed.data.map((row) => row.id)).toEqual([ids[0]]);
  });

  it('intersects with the search box', () => {
    const { provider } = makePool({
      keys: ['sk-alpha-failed-key-0001-abc', 'sk-beta-failed-key-0002-abc'],
    });
    const rows = listCredentials(provider.id, { limit: 10 }).data;
    const first = rows[0]?.id as string;
    const second = rows[1]?.id as string;
    setHealth(first, 'invalid');
    setHealth(second, 'invalid');
    execute('UPDATE provider_credentials SET label = ? WHERE id = ?', ['Alpha', first]);
    execute('UPDATE provider_credentials SET label = ? WHERE id = ?', ['Beta', second]);

    const scoped = listCredentials(provider.id, { status: 'failed', search: 'alp', limit: 10 });
    expect(scoped.data.map((row) => row.label)).toEqual(['Alpha']);
    expect(scoped.total).toBe(1);
  });
});

describe('the failure breakdown (AC-7)', () => {
  it('adds up to the filter total, whatever the pool looks like', () => {
    const { provider, ids } = makePool({ keyCount: 8 });
    const healths: CredentialHealth[] = [
      'invalid',
      'invalid',
      'exhausted',
      'error',
      'rate_limited',
      'ok',
      'invalid',
      'exhausted',
    ];
    healths.forEach((health, index) => setHealth(ids[index] as string, health));

    const scope = listCredentialIds(provider.id, { status: 'failed' });
    const breakdown = scope.breakdown as CredentialFailureBreakdown;
    expect(breakdown).toEqual({ invalid: 3, exhausted: 2, error: 1 });
    expect(breakdown.invalid + breakdown.exhausted + breakdown.error).toBe(scope.total);
    expect(scope.total).toBe(6);
  });

  it('is absent for every other filter, so nothing else pays for it', () => {
    const { provider, ids } = makePool({ keyCount: 3 });
    setHealth(ids[0] as string, 'invalid');
    expect(listCredentialIds(provider.id, { status: 'problem' }).breakdown).toBeUndefined();
    expect(listCredentialIds(provider.id, { status: 'all' }).breakdown).toBeUndefined();
    expect(listCredentialIds(provider.id, { status: 'failed' }).breakdown).toBeDefined();
  });

  it('counts an empty pool as three zeroes', () => {
    const { provider } = makePool({ keyCount: 0, keys: [] });
    const scope = listCredentialIds(provider.id, { status: 'failed' });
    expect(scope).toEqual({
      ids: [],
      total: 0,
      truncated: false,
      breakdown: { invalid: 0, exhausted: 0, error: 0 },
    });
  });
});

describe('deleting the failed keys', () => {
  it('acts on the filter with the confirmed count and returns the batch', () => {
    const { provider, ids } = makePool({ keyCount: 5 });
    setHealth(ids[0] as string, 'invalid');
    setHealth(ids[1] as string, 'error');
    setHealth(ids[2] as string, 'rate_limited');

    const scope = listCredentialIds(provider.id, { status: 'failed' });
    const result = runBulkAction(provider.id, {
      action: 'delete',
      filter: { status: 'failed' },
      expectedTotal: scope.total,
    });

    expect(result).toMatchObject({ affected: 2, missing: [] });
    expect(result.batchId).toEqual(expect.any(String));
    // The rate-limited key is still there: that is the whole point of the filter.
    expect(listCredentials(provider.id).data.map((row) => row.id)).toEqual([ids[2], ids[3], ids[4]]);
  });

  it('changes nothing when the pool moved while the dialog was open', () => {
    const { provider, ids } = makePool({ keyCount: 4 });
    setHealth(ids[0] as string, 'invalid');
    setHealth(ids[1] as string, 'invalid');
    const scope = listCredentialIds(provider.id, { status: 'failed' });

    // One of them recovered while the operator was reading the dialog.
    setHealth(ids[1] as string, 'ok');
    expect(() =>
      runBulkAction(provider.id, {
        action: 'delete',
        filter: { status: 'failed' },
        expectedTotal: scope.total,
      }),
    ).toThrow(/list changed/);
    expect(listCredentials(provider.id).data).toHaveLength(4);
  });
});
