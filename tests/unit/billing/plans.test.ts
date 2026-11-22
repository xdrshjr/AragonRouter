import { beforeEach, describe, expect, it } from 'vitest';

import {
  listPlans,
  getPlan,
  getDefaultPlan,
  updatePlan,
  ensureBillingSeed,
  planFeatureLines,
} from '@/lib/billing/plans';
import { applySubscriptionChange } from '@/lib/billing/subscriptions';
import { queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { member, setupBilling } from './fixtures';

let adminId = '';
beforeEach(() => {
  adminId = setupBilling().adminId;
});

describe('plan catalogue seed', () => {
  it('creates exactly four plans with the default prices 0 / 10 / 20 / 50 cents', () => {
    const plans = listPlans();
    expect(plans.map((p) => [p.id, p.priceCents])).toEqual([
      ['free', 0],
      ['basic', 10],
      ['advanced', 20],
      ['enterprise', 50],
    ]);
    expect(getDefaultPlan()?.id).toBe('free');
    expect(getPlan('free')).toMatchObject({ enabled: false, isDefault: true, tier: 'basic' });
    expect(getPlan('advanced')?.highlight).toBe(true);
  });

  it('does not overwrite an administrator edit when seeded again', () => {
    updatePlan('basic', { priceCents: 99 }, `admin:${adminId}`);
    ensureBillingSeed();
    expect(getPlan('basic')?.priceCents).toBe(99);
    expect(queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM billing_plans')?.n).toBe(4);
  });
});

describe('updatePlan', () => {
  it('keeps the free plan at price 0 and not purchasable', () => {
    expect(() => updatePlan('free', { priceCents: 5 }, 'a')).toThrow(
      expect.objectContaining({ code: 'free_plan_immutable_field' }),
    );
    expect(() => updatePlan('free', { enabled: true }, 'a')).toThrow(
      expect.objectContaining({ code: 'free_plan_immutable_field' }),
    );
    expect(
      updatePlan('free', { priceCents: 0, monthlyRequestLimit: 5 }, 'a').monthlyRequestLimit,
    ).toBe(5);
  });

  it('keeps at most one highlighted plan', () => {
    updatePlan('enterprise', { highlight: true }, 'a');
    expect(
      listPlans()
        .filter((p) => p.highlight)
        .map((p) => p.id),
    ).toEqual(['enterprise']);
  });

  it('validates every field', () => {
    for (const bad of [
      { priceCents: 0 },
      { priceCents: 1.5 },
      { priceCents: 10_000_001 },
      { periodDays: 0 },
      { periodDays: 367 },
      { rpmLimit: -1 },
      { mediaQuotaPct: 0 },
      { tier: 'gold' },
      { nameEn: '' },
      { highlight: 'yes' },
    ]) {
      expect(() => updatePlan('basic', bad as never, 'a')).toThrow(
        expect.objectContaining({ status: 400 }),
      );
    }
    expect(() => updatePlan('nope', {}, 'a')).toThrow(expect.objectContaining({ status: 404 }));
  });

  it('re-projects users.tier of everyone on the plan when its tier changes', () => {
    const user = member();
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'basic',
        source: 'admin',
        periodStart: Date.now(),
        periodEnd: null,
        pricePaidCents: 0,
      },
      event: 'admin_grant',
      actor: 'a',
    });
    expect(getUserById(user.id)?.tier).toBe('standard');
    updatePlan('basic', { tier: 'premium' }, 'a');
    expect(getUserById(user.id)?.tier).toBe('premium');
  });

  it('changing the free tier re-projects members without a subscription only', () => {
    const free = member('free-1');
    const paid = member('paid-1');
    applySubscriptionChange({
      userId: paid.id,
      next: {
        planId: 'basic',
        source: 'admin',
        periodStart: Date.now(),
        periodEnd: null,
        pricePaidCents: 0,
      },
      event: 'admin_grant',
      actor: 'a',
    });
    updatePlan('free', { tier: 'standard' }, 'a');
    expect(getUserById(free.id)?.tier).toBe('standard');
    expect(getUserById(paid.id)?.tier).toBe('standard');
    updatePlan('free', { tier: 'basic' }, 'a');
    expect(getUserById(free.id)?.tier).toBe('basic');
    expect(getUserById(paid.id)?.tier).toBe('standard');
  });

  it('a price change does not alter what an existing subscriber paid', () => {
    const user = member();
    applySubscriptionChange({
      userId: user.id,
      next: {
        planId: 'advanced',
        source: 'purchase',
        periodStart: Date.now(),
        periodEnd: Date.now() + 1e9,
        pricePaidCents: 20,
      },
      event: 'activated',
      actor: 'a',
    });
    updatePlan('advanced', { priceCents: 999 }, 'a');
    expect(
      queryOne<{ p: number }>('SELECT price_paid_cents AS p FROM subscriptions WHERE user_id = ?', [
        user.id,
      ])?.p,
    ).toBe(20);
  });

  it('writes an audit event with numeric before/after only', () => {
    updatePlan('basic', { priceCents: 15, nameEn: 'Secret Name' }, 'admin:x');
    const row = queryOne<{ detail: string }>(
      "SELECT detail FROM subscription_events WHERE kind = 'plan_updated'",
    );
    expect(row?.detail).toContain('price_cents: 10->15');
    expect(row?.detail).not.toContain('Secret Name');
  });
});

describe('planFeatureLines', () => {
  it('is generated from the limits, with unlimited spelled out', () => {
    const lines = planFeatureLines(getPlan('enterprise')!);
    expect(lines.en.join('|')).toContain('Unlimited requests / month');
    expect(lines.zh.join('|')).toContain('每月请求数不限');
    expect(planFeatureLines(getPlan('basic')!).en.join('|')).toContain('10,000 requests / month');
  });
});
