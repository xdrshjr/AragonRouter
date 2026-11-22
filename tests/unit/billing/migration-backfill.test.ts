import { beforeEach, describe, expect, it } from 'vitest';

import { backfillLegacySubscriptions, pickBackfillPlan } from '@/lib/billing/backfill';
import { listPlans, updatePlan } from '@/lib/billing/plans';
import { getSubscription } from '@/lib/billing/subscriptions';
import { createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/crypto';
import { execute, queryAll } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { createUser } from '@/lib/users';
import { readSetting } from '@/lib/settings';
import { setupBilling } from './fixtures';

beforeEach(() => {
  setupBilling();
});

function user(name: string, tier: 'basic' | 'standard' | 'premium') {
  return createUser({ username: name, password: 'Unit-Test-Passw0rd', tier });
}

function traffic(userId: string, requests: number, tokensEach = 0): void {
  const key = createApiKeyForActor('k', { userId, role: 'member' }, newId());
  for (let i = 0; i < requests; i += 1) {
    insertRequestLog({
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'm',
      upstream: 'u',
      status: 200,
      latencyMs: 1,
      inputTokens: tokensEach,
      outputTokens: 0,
      apiKeyId: key.public.id,
      error: null,
      stream: false,
    });
  }
}

describe('backfillLegacySubscriptions (PD-8)', () => {
  it('maps standard -> basic and premium -> advanced permanently, and gives basic-tier users no row', () => {
    const light = user('light-user', 'basic');
    const mid = user('mid-user', 'standard');
    const high = user('high-user', 'premium');
    expect(backfillLegacySubscriptions()).toBe(2);
    expect(getSubscription(light.id)).toBeNull();
    expect(getSubscription(mid.id)).toMatchObject({
      planId: 'basic',
      source: 'legacy',
      periodEnd: null,
      pricePaidCents: 0,
    });
    expect(getSubscription(high.id)).toMatchObject({
      planId: 'advanced',
      source: 'legacy',
      periodEnd: null,
    });
  });

  it('lifts heavy users to the first plan that holds their last-30-day usage (RV-6)', () => {
    const heavyBasic = user('heavy-basic', 'basic');
    const heavyStandard = user('heavy-std', 'standard');
    const heavyTokens = user('heavy-tok', 'basic');
    traffic(heavyBasic.id, 1200);
    traffic(heavyStandard.id, 1);
    traffic(heavyTokens.id, 2, 150_000);
    backfillLegacySubscriptions();
    // 1200 requests exceed the free plan (1000); basic (10,000) holds them
    expect(getSubscription(heavyBasic.id)?.planId).toBe('basic');
    expect(getSubscription(heavyStandard.id)?.planId).toBe('basic');
    // 300k tokens exceed free (200k); basic (2M) holds them
    expect(getSubscription(heavyTokens.id)?.planId).toBe('basic');
  });

  it('lifts past basic and advanced when the usage needs it', () => {
    const plans = listPlans();
    expect(pickBackfillPlan(plans, 'basic', { requests: 20_000, tokens: 0 })?.id).toBe('advanced');
    expect(pickBackfillPlan(plans, 'free', { requests: 0, tokens: 5_000_000 })?.id).toBe(
      'advanced',
    );
    expect(pickBackfillPlan(plans, 'advanced', { requests: 60_000, tokens: 0 })?.id).toBe(
      'enterprise',
    );
  });

  it('falls back to enterprise when nothing else fits', () => {
    const plans = listPlans();
    const pick = pickBackfillPlan(plans, 'free', { requests: 10_000_000, tokens: 0 });
    expect(pick?.id).toBe('enterprise');
    expect(pickBackfillPlan(plans, 'basic', { requests: 5, tokens: 5 })?.id).toBe('basic');
  });

  it('never re-runs, even after the subscriptions are cleared', () => {
    user('mid-user', 'standard');
    expect(backfillLegacySubscriptions()).toBe(1);
    expect(readSetting('billing.backfill_done')).toBe('1');
    execute('DELETE FROM subscriptions');
    expect(backfillLegacySubscriptions()).toBe(0);
    expect(queryAll('SELECT user_id FROM subscriptions')).toHaveLength(0);
  });

  it('skips administrators and users who already have a subscription', () => {
    const existing = user('existing-u', 'premium');
    execute(
      "INSERT INTO subscriptions (user_id, plan_id, source, period_start, period_end, price_paid_cents, created_at, updated_at) VALUES (?, 'enterprise', 'admin', 1, NULL, 0, 1, 1)",
      [existing.id],
    );
    backfillLegacySubscriptions();
    expect(getSubscription(existing.id)?.planId).toBe('enterprise');
    expect(
      queryAll(
        "SELECT user_id FROM subscriptions s JOIN users u ON u.id = s.user_id WHERE u.role = 'admin'",
      ),
    ).toHaveLength(0);
  });
});

describe('schema (AC-1, migration)', () => {
  it('creates the five billing tables and four plans on a fresh database; request_logs gains no column', () => {
    const tables = queryAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).map((t) => t.name);
    for (const name of [
      'billing_plans',
      'subscriptions',
      'payment_orders',
      'subscription_events',
      'plan_usage',
    ]) {
      expect(tables).toContain(name);
    }
    expect(queryAll('SELECT id FROM billing_plans')).toHaveLength(4);
    const columns = queryAll<{ name: string }>('PRAGMA table_info(request_logs)').map(
      (c) => c.name,
    );
    expect(columns.filter((name) => /plan|subscription|billing/i.test(name))).toEqual([]);
  });
});
