import { createApiKey, createApiKeyForActor } from '@/lib/apikeys';
import { queryAll } from '@/lib/db';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import { resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { resetNeedStoreForTests } from '@/lib/agent/capability/needs';
import {
  invalidateAgentConfigCache,
  loadAgentConfig,
  mergeAgentConfig,
  saveAgentConfig,
} from '@/lib/agent/config';
import { FastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetPolicyFastCacheForTests } from '@/lib/agent/policy';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { createProvider } from '@/lib/providers';
import { createMemberUser } from '../../test-helpers';
import { setupReadyMedia } from './helpers';

export const OPS_MODEL = 'claude-test';
export const OPS_HOST = 'gw.test';

export interface OpsWorld {
  userId: string;
  /** A key owned by the member. */
  keyId: string;
  providerId: string;
}

/** A request that carries a valid origin, the way an admin's browser request does. */
export function hostRequest(): Request {
  return new Request(`http://${OPS_HOST}/api/admin`, { headers: { host: OPS_HOST } });
}

/**
 * A fresh database where everything on the capability path is on: layer, master switch, the
 * reflection model policy, a reachable fast model, two ready capabilities and a member with a key.
 * Each test then closes exactly the gate it wants to look at.
 */
export function setupOps(): OpsWorld {
  const { userId } = setupReadyMedia();
  resetPolicyCachesForTests();
  resetPolicyFastCacheForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetUnclassifiedToolsForTests();
  resetCapabilityStatesForTests();
  resetNeedStoreForTests();
  resetFastBreakerForTests(new FastBreaker());
  delete process.env.AGENT_LAYER;
  const provider = createProvider({
    name: 'fast',
    protocol: 'openai',
    baseUrl: 'https://fast.example/v1/',
    apiKey: 'sk-openai-upstream-secret-value',
  });
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      defaults: { reflection: true },
      capability: { enabled: true },
      fast: { target: { kind: 'provider', providerId: provider.id, modelId: 'fast-x' } },
    }),
  );
  invalidateAgentConfigCache();
  upsertModelPolicy(OPS_MODEL, { reflection: true, gene: true, memory: true });
  const owner = { userId, role: 'member' as const };
  const keyId = 'key-owned';
  createApiKeyForActor('owned', owner, keyId);
  return { userId, keyId, providerId: provider.id };
}

export function systemKey(id = 'key-system'): string {
  createApiKey('system', id);
  return id;
}

export function ownedKey(name: string, id: string): { keyId: string; userId: string } {
  const user = createMemberUser(name);
  createApiKeyForActor(name, { userId: user.id, role: 'member' }, id);
  return { keyId: id, userId: user.id };
}

/** Row counts of every table plus the process counters: "nothing was written" in one value. */
export function worldFingerprint(): string {
  const tables = queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const counts = tables.map(({ name }) => ({
    name,
    rows: queryAll<{ n: number }>(`SELECT COUNT(*) AS n FROM ${name}`)[0]?.n ?? 0,
  }));
  return JSON.stringify({ counts, counters: skipCounters().snapshot() });
}
