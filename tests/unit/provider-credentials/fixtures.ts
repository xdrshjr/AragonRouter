import { createProvider } from '@/lib/providers';
import { listCredentials } from '@/lib/provider-credentials';
import type { KeyStrategy, Protocol, ProviderPublic } from '@/lib/types';

/** Distinct, realistic-looking upstream keys (16+ characters so the mask is partial). */
export function poolKeys(count: number, prefix = 'sk-pool'): string[] {
  return Array.from({ length: count }, (_, index) => {
    const serial = String(index + 1).padStart(4, '0');
    return `${prefix}-secret-${serial}-abcdefghij`;
  });
}

export interface PoolFixtureOptions {
  keys?: string[];
  keyCount?: number;
  name?: string;
  protocol?: Protocol;
  baseUrl?: string;
  strategy?: KeyStrategy;
  maxAttempts?: number;
}

export interface PoolFixture {
  provider: ProviderPublic;
  keys: string[];
  /** Credential ids in priority order (same order as `keys`). */
  ids: string[];
}

/** A provider whose pool already holds `keys`, built through the production entry point. */
export function makePool(options: PoolFixtureOptions = {}): PoolFixture {
  const keys = options.keys ?? poolKeys(options.keyCount ?? 3);
  const provider = createProvider({
    name: options.name ?? 'pool-provider',
    protocol: options.protocol ?? 'anthropic',
    baseUrl: options.baseUrl ?? 'https://pool.test',
    apiKeys: keys,
    keyStrategy: options.strategy ?? 'failover',
    keyMaxAttempts: options.maxAttempts ?? 3,
  });
  const ids = listCredentials(provider.id, { limit: 500 }).data.map((entry) => entry.id);
  return { provider, keys, ids };
}
