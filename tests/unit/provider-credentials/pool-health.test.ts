import { beforeEach, describe, expect, it } from 'vitest';
import { execute } from '@/lib/db';
import { getProvider, listProviders, updateProvider } from '@/lib/providers';
import {
  listPoolAlerts,
  poolLevel,
  readAllPoolHealth,
  readPoolHealth,
} from '@/lib/provider-credentials';
import { prepareTestEnv } from '../test-helpers';
import { makePool } from './fixtures';

const NOW = Date.now();

beforeEach(() => {
  prepareTestEnv();
});

function setHealth(ids: string[], health: string): void {
  ids.forEach((id) => execute('UPDATE provider_credentials SET health = ? WHERE id = ?', [health, id]));
}

function cool(ids: string[]): void {
  ids.forEach((id) =>
    execute('UPDATE provider_credentials SET cooldown_until = ? WHERE id = ?', [NOW + 60_000, id]),
  );
}

describe('poolLevel', () => {
  it('follows min(enabled, max(2, ceil(20%))) as the low-water mark', () => {
    expect(poolLevel({ enabled: 0, usable: 0 })).toBe('empty');
    expect(poolLevel({ enabled: 1, usable: 1 })).toBe('ok');
    expect(poolLevel({ enabled: 1, usable: 0 })).toBe('depleted');
    expect(poolLevel({ enabled: 2, usable: 2 })).toBe('ok');
    expect(poolLevel({ enabled: 2, usable: 1 })).toBe('low');
    expect(poolLevel({ enabled: 5, usable: 2 })).toBe('ok');
    expect(poolLevel({ enabled: 5, usable: 1 })).toBe('low');
    expect(poolLevel({ enabled: 50, usable: 10 })).toBe('ok');
    expect(poolLevel({ enabled: 50, usable: 9 })).toBe('low');
    expect(poolLevel({ enabled: 50, usable: 0 })).toBe('depleted');
  });
});

describe('readPoolHealth', () => {
  it('counts usable keys without double-subtracting overlapping conditions', () => {
    const { provider, ids } = makePool({ keyCount: 6 });
    setHealth(ids.slice(0, 2), 'invalid');
    cool(ids.slice(1, 3)); // ids[1] is both invalid and cooling
    execute('UPDATE provider_credentials SET enabled = 0 WHERE id = ?', [ids[5] as string]);
    execute('UPDATE provider_credentials SET expires_at = ? WHERE id = ?', [NOW - 1, ids[4] as string]);
    execute('UPDATE provider_credentials SET expires_at = ? WHERE id = ?', [NOW + 86_400_000, ids[3] as string]);
    const pool = readPoolHealth(provider.id, NOW);
    expect(pool).toMatchObject({
      total: 6,
      enabled: 5,
      usable: 1, // only ids[3]
      cooling: 2,
      attention: 2,
      expiring: 1,
      expired: 1,
    });
    expect(pool.level).toBe('low');
  });

  it('is the source of the provider card and stays quiet for a healthy single key', () => {
    const { provider } = makePool({ keyCount: 1 });
    expect(getProvider(provider.id)?.pool).toMatchObject({ enabled: 1, usable: 1, level: 'ok' });
    expect(listProviders()[0]?.pool.level).toBe('ok');
    expect(readAllPoolHealth().get(provider.id)?.level).toBe('ok');
    expect(listPoolAlerts()).toEqual([]);
  });
});

describe('listPoolAlerts', () => {
  it('flags low and depleted pools only, never empty or disabled providers', () => {
    const low = makePool({ keyCount: 5, name: 'low', keys: Array.from({ length: 5 }, (_, i) => `sk-low-secret-000${i}-abcdefghij`) });
    const depleted = makePool({ keyCount: 3, name: 'depleted', keys: Array.from({ length: 3 }, (_, i) => `sk-dep-secret-000${i}-abcdefghij`) });
    const healthy = makePool({ keyCount: 3, name: 'healthy', keys: Array.from({ length: 3 }, (_, i) => `sk-ok-secret-0000${i}-abcdefghij`) });
    const off = makePool({ keyCount: 2, name: 'off', keys: ['sk-off-secret-00001-abcdefghij', 'sk-off-secret-00002-abcdefghij'] });
    const empty = makePool({ keyCount: 0, keys: [], name: 'empty' });
    setHealth(low.ids.slice(0, 4), 'invalid');
    cool(depleted.ids);
    setHealth(off.ids, 'invalid');
    updateProvider(off.provider.id, { enabled: false });
    const alerts = listPoolAlerts(NOW);
    const byName = Object.fromEntries(alerts.map((alert) => [alert.name, alert]));
    expect(Object.keys(byName).sort()).toEqual(['depleted', 'low']);
    expect(byName.low).toMatchObject({ level: 'low', usable: 1, enabled: 5, providerId: low.provider.id });
    expect(byName.depleted).toMatchObject({ level: 'depleted', usable: 0 });
    expect(healthy.provider.id).toBeTruthy();
    expect(empty.provider.id).toBeTruthy();
  });
});
