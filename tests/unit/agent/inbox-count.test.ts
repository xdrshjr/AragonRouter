import { beforeEach, describe, expect, it } from 'vitest';
import { GET as countRoute } from '@/app/api/me/agent/inbox/count/route';
import { GET as sessionRoute } from '@/app/api/auth/session/route';
import { invalidateAgentConfigCache, loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { createGene } from '@/lib/agent/gene/repository';
import { inboxCountFor } from '@/lib/agent/inbox-count';
import { createMemory } from '@/lib/agent/memory/repository';
import { resetPolicyCachesForTests, setTierGrant, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests, setDisabledByAdmin } from '@/lib/agent/prefs';
import { updateUser } from '@/lib/users';
import { createMemberUser, jsonRequest, memberHeaders, prepareTestEnv, readJson } from '../test-helpers';

const URL_COUNT = 'http://localhost/api/me/agent/inbox/count';
const CTX = { limits: { perUserCap: 300 }, actor: 'learner' as const, status: 'candidate' as const };

function enable(): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
  upsertModelPolicy('claude-test', { gene: true, memory: true });
}

function seed(userId: string, genes: number): void {
  for (let i = 0; i < genes; i += 1) {
    createGene(userId, { type: 'knowledge', name: `Learned ${i}`, body: 'x' }, CTX);
  }
}

async function fetchCount(headers: Record<string, string>): Promise<{ available: boolean; count: number }> {
  const response = await countRoute(jsonRequest(URL_COUNT, { method: 'GET', headers }));
  expect(response.status).toBe(200);
  const body = await readJson<{ data?: { available: boolean; count: number }; available?: boolean; count?: number }>(response);
  return (body.data ?? body) as { available: boolean; count: number };
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
});

describe('GET /api/me/agent/inbox/count (AC-72)', () => {
  it('counts candidate genes and pending memories of the caller only', async () => {
    enable();
    const mine = createMemberUser('badge-mine');
    const other = createMemberUser('badge-other');
    seed(mine.id, 2);
    seed(other.id, 5);
    createMemory(mine.id, { title: 'Pending', body: 'learned fact', source: 'agent' }, { perUserCap: 500, status: 'pending' });
    const result = await fetchCount(memberHeaders(mine));
    expect(result.available).toBe(true);
    expect(result.count).toBe(inboxCountFor(mine.id).count);
    expect(result.count).toBe(3);
    expect(inboxCountFor(other.id).count).toBe(5);
  });

  it('is unavailable when the master switch is off', () => {
    const user = createMemberUser('badge-off');
    seed(user.id, 1);
    expect(inboxCountFor(user.id)).toEqual({ available: false, count: 0 });
  });

  it('is unavailable when the layer is switched off', () => {
    enable();
    const user = createMemberUser('badge-layer');
    process.env.AGENT_LAYER = 'off';
    try {
      expect(inboxCountFor(user.id)).toEqual({ available: false, count: 0 });
    } finally {
      delete process.env.AGENT_LAYER;
    }
  });

  it('is unavailable for a user an administrator paused', () => {
    enable();
    const user = createMemberUser('badge-paused');
    seed(user.id, 1);
    setDisabledByAdmin(user.id, true, 'pause');
    expect(inboxCountFor(user.id).available).toBe(false);
  });

  it('is unavailable when the tier is granted none of the features, and available again once granted', () => {
    enable();
    const user = createMemberUser('badge-tier');
    updateUser(user.id, { tier: 'basic' });
    for (const feature of ['reflection', 'gene', 'memory'] as const) setTierGrant(feature, 'basic', false);
    expect(inboxCountFor(user.id).available).toBe(false);
    setTierGrant('gene', 'basic', true);
    expect(inboxCountFor(user.id).available).toBe(true);
  });

  it('answers 401 to a guest and leaves the session endpoint contract alone', async () => {
    expect((await countRoute(jsonRequest(URL_COUNT, { method: 'GET' }))).status).toBe(401);
    const session = await sessionRoute(jsonRequest('http://localhost/api/auth/session', { method: 'GET' }));
    const text = JSON.stringify(await readJson(session));
    expect(text).not.toContain('inbox');
    expect(text).not.toContain('agent');
  });
});
