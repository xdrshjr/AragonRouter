import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import type { AgentPlan } from '@/lib/agent/types';
import { describeCapabilitiesFor } from '@/lib/media/view';
import type { CapabilityId, MediaCaller } from '@/lib/media/types';

/** The only plan fields availability reads: enough for the chain explainer to ask without a real plan. */
export type PlanIdentity = Pick<AgentPlan, 'userId' | 'keyId' | 'tier' | 'isAdmin'>;

/** One capability as this caller may use it right now. */
export interface CapabilityView {
  id: CapabilityId;
  /** `null` = unlimited. */
  quotaLeft: number | null;
  limits: Record<string, unknown>;
}

/**
 * The plan seen as a media caller. It mirrors `callerFromKey` (api-helpers.ts) field by field:
 * the media list must agree with what the next real call from the same key would decide, and
 * a test compares the two. An administrator is not tier limited.
 */
export function callerOfPlan(plan: PlanIdentity): MediaCaller {
  return {
    via: 'key',
    userId: plan.userId,
    apiKeyId: plan.keyId,
    tier: plan.isAdmin ? null : plan.tier,
    isAdmin: plan.isAdmin,
    isUnscoped: plan.isAdmin,
    key: `user:${plan.userId}`,
  };
}

interface CacheEntry {
  at: number;
  views: CapabilityView[];
}

const cache = new Map<string, CacheEntry>();

function cacheKeyOf(plan: PlanIdentity): string {
  return `${plan.userId}:${plan.tier}:${plan.isAdmin ? 1 : 0}`;
}

function remember(key: string, entry: CacheEntry): void {
  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > CAPABILITY_LIMITS.availabilityCacheCap) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function usableViews(caller: MediaCaller, now: number): CapabilityView[] {
  return describeCapabilitiesFor(caller, now)
    .filter((entry) => entry.available && entry.quota.remaining !== 0)
    .map((entry) => ({ id: entry.id, quotaLeft: entry.quota.remaining, limits: entry.limits }));
}

/**
 * The capabilities that are switched on, granted to this member's tier, configured and not out
 * of quota (CA-INV-3). Cached for a few seconds per account: a strong intent is rare, but a
 * busy Agent may trigger it on consecutive requests. A database error propagates to the
 * caller, which turns it into "no card" (CA-INV-2).
 */
export function listUsableCapabilities(plan: PlanIdentity, now: number = Date.now()): CapabilityView[] {
  const key = cacheKeyOf(plan);
  const hit = cache.get(key);
  if (hit && now - hit.at < CAPABILITY_LIMITS.availabilityCacheMs) return hit.views;
  const views = usableViews(callerOfPlan(plan), now);
  remember(key, { at: now, views });
  return views;
}

export function resetAvailabilityCacheForTests(): void {
  cache.clear();
}
