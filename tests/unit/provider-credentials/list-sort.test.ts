import { beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import {
  CREDENTIAL_SORT_KEYS,
  SORT_SQL,
  listCredentials,
  type CredentialSortKey,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

beforeEach(() => {
  prepareTestEnv();
});

interface Spec {
  label: string;
  health: string;
  lastUsed: number | null;
  lastChecked: number | null;
  latency: number | null;
  failures: number;
  expires: number | null;
  created: number;
}

const SPECS: Spec[] = [
  { label: 'bravo', health: 'ok', lastUsed: 300, lastChecked: 30, latency: 90, failures: 2, expires: 5000, created: 1 },
  { label: 'Alpha', health: 'invalid', lastUsed: null, lastChecked: 10, latency: null, failures: 0, expires: null, created: 3 },
  { label: 'charlie', health: 'rate_limited', lastUsed: 100, lastChecked: null, latency: 40, failures: 7, expires: 4000, created: 2 },
  { label: 'delta', health: 'unknown', lastUsed: 100, lastChecked: 20, latency: 40, failures: 7, expires: null, created: 4 },
];

function seed() {
  const pool = makePool({ keyCount: SPECS.length });
  SPECS.forEach((spec, index) => {
    execute(
      `UPDATE provider_credentials
          SET label = ?, health = ?, last_used_at = ?, last_checked_at = ?,
              last_check_latency_ms = ?, failure_count = ?, expires_at = ?, created_at = ?
        WHERE id = ?`,
      [spec.label, spec.health, spec.lastUsed, spec.lastChecked, spec.latency, spec.failures,
        spec.expires, spec.created, pool.ids[index] as string],
    );
  });
  return pool;
}

function order(providerId: string, sort: string, direction: string): string[] {
  return listCredentials(providerId, { sort, order: direction }).data.map((c) => c.label);
}

describe('credential sorting', () => {
  it('orders by every key in both directions, nulls last, equal values as a group', () => {
    const { provider } = seed();
    // Rows that tie on the value are ordered by id (random here), so they form a group.
    type Groups = string[][];
    const expected: Record<CredentialSortKey, [Groups, Groups]> = {
      priority: [[['bravo'], ['Alpha'], ['charlie'], ['delta']], [['delta'], ['charlie'], ['Alpha'], ['bravo']]],
      label: [[['Alpha'], ['bravo'], ['charlie'], ['delta']], [['delta'], ['charlie'], ['bravo'], ['Alpha']]],
      health: [[['Alpha'], ['charlie'], ['delta'], ['bravo']], [['bravo'], ['delta'], ['charlie'], ['Alpha']]],
      lastUsed: [[['charlie', 'delta'], ['bravo'], ['Alpha']], [['bravo'], ['charlie', 'delta'], ['Alpha']]],
      lastChecked: [[['Alpha'], ['delta'], ['bravo'], ['charlie']], [['bravo'], ['delta'], ['Alpha'], ['charlie']]],
      latency: [[['charlie', 'delta'], ['bravo'], ['Alpha']], [['bravo'], ['charlie', 'delta'], ['Alpha']]],
      failures: [[['Alpha'], ['bravo'], ['charlie', 'delta']], [['charlie', 'delta'], ['bravo'], ['Alpha']]],
      expires: [[['charlie'], ['bravo'], ['Alpha', 'delta']], [['bravo'], ['charlie'], ['Alpha', 'delta']]],
      created: [[['bravo'], ['charlie'], ['Alpha'], ['delta']], [['delta'], ['Alpha'], ['charlie'], ['bravo']]],
    };
    const grouped = (labels: string[], groups: Groups): string[][] => {
      let cursor = 0;
      return groups.map((group) => {
        const slice = labels.slice(cursor, cursor + group.length).sort();
        cursor += group.length;
        return slice;
      });
    };
    for (const key of CREDENTIAL_SORT_KEYS) {
      const [ascending, descending] = expected[key];
      expect(grouped(order(provider.id, key, 'asc'), ascending), `${key} asc`).toEqual(
        ascending.map((group) => [...group].sort()),
      );
      expect(grouped(order(provider.id, key, 'desc'), descending), `${key} desc`).toEqual(
        descending.map((group) => [...group].sort()),
      );
    }
  });

  it('is stable: equal values keep the same order across calls and pages', () => {
    const { provider } = seed();
    const first = order(provider.id, 'failures', 'asc');
    expect(order(provider.id, 'failures', 'asc')).toEqual(first);
    const paged = [0, 1, 2, 3].map(
      (offset) => listCredentials(provider.id, { sort: 'failures', limit: 1, offset }).data[0]?.label,
    );
    expect(paged).toEqual(first);
  });

  it('pages by offset, reports the total and gives no cursor for a custom order', () => {
    const { provider } = seed();
    const page = listCredentials(provider.id, { sort: 'label', limit: 2, offset: 2 });
    expect(page.data.map((c) => c.label)).toEqual(['charlie', 'delta']);
    expect(page).toMatchObject({ total: 4, nextCursor: null });
    expect(listCredentials(provider.id, { limit: 2 }).nextCursor).toEqual(expect.any(String));
    expect(listCredentials(provider.id, { status: 'problem' }).total).toBe(2);
  });

  it('rejects unknown sorts, orders and offsets before building any SQL', () => {
    const { provider } = seed();
    for (const sort of ['label; DROP TABLE providers', 'constructor', '__proto__', 'LABEL', "x'--"]) {
      expect(() => listCredentials(provider.id, { sort })).toThrow(/sort must be one of/);
    }
    expect(() => listCredentials(provider.id, { order: 'up' })).toThrow(/order must be/);
    expect(() => listCredentials(provider.id, { offset: -1 })).toThrow(/offset/);
    expect(() => listCredentials(provider.id, { offset: 5001 })).toThrow(/offset/);
    expect(() => listCredentials(provider.id, { offset: 'abc' })).toThrow(/offset/);
    expect(listCredentials(provider.id, { offset: 5000 }).data).toEqual([]);
  });

  it('maps every sort key to a fixed fragment that carries no placeholder or quote', () => {
    for (const key of CREDENTIAL_SORT_KEYS) {
      const sql = SORT_SQL[key];
      expect(sql).not.toMatch(/[?;]|--/);
    }
    expect(Object.keys(SORT_SQL).sort()).toEqual([...CREDENTIAL_SORT_KEYS].sort());
  });
});
