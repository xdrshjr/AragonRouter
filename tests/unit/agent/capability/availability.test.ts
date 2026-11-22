import { beforeEach, describe, expect, it } from 'vitest';
import { authorizeMediaCaller } from '@/lib/api-helpers';
import { createApiKeyForActor } from '@/lib/apikeys';
import { bootstrapAdmin, createMemberUser } from '../../test-helpers';
import {
  callerOfPlan,
  listUsableCapabilities,
  resetAvailabilityCacheForTests,
} from '@/lib/agent/capability/availability';
import { setCapabilityDefaultLimit, setCapabilityEnabled, setCapabilityGrant } from '@/lib/media/catalog';
import { quotaScopeOf, reserveQuota } from '@/lib/media/quota';
import { describeCapabilitiesFor } from '@/lib/media/view';
import type { AgentPlan } from '@/lib/agent/types';
import { setupReadyMedia } from './helpers';

let memberId = '';

function planFor(userId: string, keyId: string, patch: Partial<AgentPlan> = {}): AgentPlan {
  return { userId, keyId, isAdmin: false, tier: 'basic', capability: true, ...patch } as AgentPlan;
}

function keyCaller(userId: string, role: 'member' | 'admin', id: string) {
  const { key } = createApiKeyForActor('k', { userId, role }, id, role === 'admin' ? { ownerUserId: userId } : {});
  const result = authorizeMediaCaller(new Request('http://x/y', { headers: { 'x-api-key': key } }));
  if (!result.ok) throw new Error('key rejected');
  return result.caller;
}

beforeEach(() => {
  ({ userId: memberId } = setupReadyMedia());
  resetAvailabilityCacheForTests();
});

describe('capability availability (AC-CA-4)', () => {
  it('is the caller the media routes would build for the same key, member and administrator', () => {
    const member = keyCaller(memberId, 'member', 'key-m');
    expect(callerOfPlan(planFor(memberId, 'key-m'))).toEqual(member);
    const admin = bootstrapAdmin();
    const adminCaller = keyCaller(admin.id, 'admin', 'key-a');
    expect(callerOfPlan(planFor(admin.id, 'key-a', { isAdmin: true }))).toEqual(adminCaller);
  });

  it('agrees with GET /api/v1/capabilities about who may use what, including a tier the grant refuses', () => {
    const plan = planFor(memberId, 'key-m');
    const usable = () => listUsableCapabilities(plan).map((view) => view.id);
    const listed = () =>
      describeCapabilitiesFor(keyCaller(memberId, 'member', `key-${Math.random()}`), Date.now())
        .filter((entry) => entry.available && entry.quota.remaining !== 0)
        .map((entry) => entry.id);
    expect(usable()).toEqual(['ai_image', 'video_search']);
    expect(usable()).toEqual(listed());

    setCapabilityGrant('ai_image', 'basic', false, 'user:test');
    resetAvailabilityCacheForTests();
    expect(usable()).toEqual(['video_search']);
    expect(usable()).toEqual(listed());
  });

  it('drops a capability that is switched off or whose quota is spent, and offers it to an administrator', () => {
    const plan = planFor(memberId, 'key-m');
    setCapabilityEnabled('video_search', false, 'user:test');
    setCapabilityDefaultLimit('ai_image', 1, 'user:test');
    const caller = callerOfPlan(plan);
    reserveQuota({ scope: quotaScopeOf(caller), capabilityId: 'ai_image', units: 1, limit: 1 });
    resetAvailabilityCacheForTests();
    expect(listUsableCapabilities(plan)).toEqual([]);
    const admin = bootstrapAdmin();
    const adminIds = listUsableCapabilities(planFor(admin.id, 'key-a', { isAdmin: true })).map((view) => view.id);
    expect(adminIds).toEqual(['ai_image']);
  });

  it('reports the remaining quota and the caller own limits, and caches for a few seconds', () => {
    const plan = planFor(memberId, 'key-m');
    const first = listUsableCapabilities(plan, 1_000);
    expect(first[0]).toMatchObject({ id: 'ai_image', quotaLeft: 20 });
    expect(first[0]?.limits).toHaveProperty('sizes');
    setCapabilityEnabled('ai_image', false, 'user:test');
    expect(listUsableCapabilities(plan, 2_000)).toBe(first);
    expect(listUsableCapabilities(plan, 7_000).map((view) => view.id)).toEqual(['video_search']);
    expect(createMemberUser('carol').id).toBe(memberId);
  });
});
