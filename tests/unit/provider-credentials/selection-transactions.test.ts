import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, queryOne } from '@/lib/db';
import { selectCredentialOrder } from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

beforeEach(() => {
  prepareTestEnv();
});

function countBegins(run: () => void): number {
  const db = getDb();
  const original = db.exec.bind(db);
  const statements: string[] = [];
  const spy = vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
    statements.push(sql);
    return original(sql);
  });
  try {
    run();
  } finally {
    spy.mockRestore();
  }
  return statements.filter((sql) => /^\s*BEGIN/i.test(sql)).length;
}

describe('selectCredentialOrder write transactions', () => {
  it.each(['failover', 'random'] as const)('%s reads without opening a transaction', (strategy) => {
    const { provider } = makePool({ keyCount: 4, strategy });
    expect(countBegins(() => selectCredentialOrder(provider.id))).toBe(0);
  });

  it('round-robin still advances the cursor atomically', () => {
    const { provider } = makePool({ keyCount: 4, strategy: 'round-robin' });
    expect(countBegins(() => selectCredentialOrder(provider.id))).toBe(1);
    const row = queryOne<{ key_cursor: number }>(
      'SELECT key_cursor FROM providers WHERE id = ?',
      [provider.id],
    );
    expect(Number(row?.key_cursor)).toBe(1);
  });

  it('returns nothing for an unknown provider without touching the database for writes', () => {
    expect(countBegins(() => expect(selectCredentialOrder('missing')).toEqual([]))).toBe(0);
  });
});
