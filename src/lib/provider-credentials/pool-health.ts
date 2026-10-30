import { queryAll } from '@/lib/db';
import type { PoolAlert, PoolHealth, PoolLevel } from '@/lib/types';
import { countAllPools, countPool, emptyPoolCounts, type PoolCounts } from './repository';

/** Share of the enabled keys that must stay usable before the pool is called low. */
const LOW_SHARE = 0.2;
/** Never alert above this many usable keys: two healthy keys are a working pool. */
const LOW_FLOOR = 2;

/**
 * Alert level of a pool.
 *
 * `threshold = min(enabled, max(2, ceil(enabled * 0.2)))`: a pool of one healthy key is
 * `ok` (every single-key deployment migrated from the old model must stay quiet), two
 * enabled keys with one down is `low`, and `empty` (nothing enabled) is a configuration
 * state rather than a fault.
 */
export function poolLevel(counts: Pick<PoolCounts, 'enabled' | 'usable'>): PoolLevel {
  if (counts.enabled === 0) return 'empty';
  if (counts.usable === 0) return 'depleted';
  const threshold = Math.min(
    counts.enabled,
    Math.max(LOW_FLOOR, Math.ceil(counts.enabled * LOW_SHARE)),
  );
  return counts.usable >= threshold ? 'ok' : 'low';
}

export function toPoolHealth(counts: PoolCounts): PoolHealth {
  return { ...counts, level: poolLevel(counts) };
}

export function emptyPoolHealth(): PoolHealth {
  return toPoolHealth(emptyPoolCounts());
}

/** Health of one provider's pool. */
export function readPoolHealth(providerId: string, now: number = Date.now()): PoolHealth {
  return toPoolHealth(countPool(providerId, now));
}

/** Health of every provider's pool in one aggregate query, keyed by provider id. */
export function readAllPoolHealth(now: number = Date.now()): Map<string, PoolHealth> {
  const health = new Map<string, PoolHealth>();
  for (const [providerId, counts] of countAllPools(now)) {
    health.set(providerId, toPoolHealth(counts));
  }
  return health;
}

interface ProviderNameRow {
  id: string;
  name: string;
}

/**
 * Pools that need the operator now: `low` or `depleted`, for enabled providers only. A
 * disabled provider is switched off on purpose and an `empty` pool is a to-do, so neither
 * raises an alert.
 */
export function listPoolAlerts(now: number = Date.now()): PoolAlert[] {
  const health = readAllPoolHealth(now);
  const providers = queryAll<ProviderNameRow>(
    'SELECT id, name FROM providers WHERE enabled = 1 ORDER BY created_at ASC, id ASC',
  );
  const alerts: PoolAlert[] = [];
  for (const provider of providers) {
    const pool = health.get(provider.id);
    if (!pool || (pool.level !== 'low' && pool.level !== 'depleted')) continue;
    alerts.push({
      providerId: provider.id,
      name: provider.name,
      level: pool.level,
      usable: pool.usable,
      enabled: pool.enabled,
    });
  }
  return alerts;
}
