import { describe, expect, it } from 'vitest';

import {
  PlanNotPurchasableError,
  DowngradeNotAllowedError,
  BillingError,
} from '@/lib/billing/errors';
import {
  DAY_MS,
  USAGE_CYCLE_DAYS,
  formatCents,
  isHigherTier,
  monthStartUtc,
  parseMoneyToCents,
  quoteOrder,
  remainingCreditCents,
  resetsAtOf,
  windowStartOf,
} from '@/lib/billing/pricing';
import type { BillingPlan, Subscription } from '@/lib/billing/types';

function plan(id: BillingPlan['id'], priceCents: number, sortOrder: number): BillingPlan {
  return {
    id,
    nameZh: id,
    nameEn: id,
    descriptionZh: '',
    descriptionEn: '',
    priceCents,
    periodDays: 30,
    tier: 'standard',
    monthlyRequestLimit: 0,
    monthlyTokenLimit: 0,
    rpmLimit: 0,
    maxActiveKeys: 0,
    mediaQuotaPct: 100,
    highlight: false,
    enabled: true,
    isDefault: id === 'free',
    sortOrder,
    createdAt: 0,
    updatedAt: 0,
  };
}

const FREE = plan('free', 0, 0);
const BASIC = plan('basic', 10, 1);
const ADVANCED = plan('advanced', 20, 2);
const ENTERPRISE = plan('enterprise', 50, 3);
const NOW = Date.UTC(2026, 10, 22, 12, 0, 0);

function sub(planId: Subscription['planId'], over: Partial<Subscription> = {}): Subscription {
  return {
    userId: 'u1',
    planId,
    source: 'purchase',
    periodStart: NOW - 10 * DAY_MS,
    periodEnd: NOW + 20 * DAY_MS,
    pricePaidCents: 20,
    lastOrderId: null,
    note: null,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

describe('parseMoneyToCents', () => {
  it.each([
    ['0.1', 10],
    ['0.10', 10],
    ['1', 100],
    ['12.34', 1234],
    ['0.01', 1],
    ['100000.00', 10_000_000],
  ])('accepts %s as %i cents', (input, cents) => {
    expect(parseMoneyToCents(input)).toBe(cents);
  });

  it.each(['1e2', ' 0.10', '0.10 ', '0.101', '-1', '', '.5', '1.', 'abc', '0,10', '+1'])(
    'rejects %j',
    (input) => {
      expect(parseMoneyToCents(input)).toBeNull();
    },
  );

  it('rejects a non-string', () => {
    expect(parseMoneyToCents(0.1)).toBeNull();
    expect(parseMoneyToCents(undefined)).toBeNull();
  });
});

describe('formatCents', () => {
  it('prints two decimals', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(5)).toBe('0.05');
    expect(formatCents(10)).toBe('0.10');
    expect(formatCents(1234)).toBe('12.34');
  });
});

describe('remainingCreditCents', () => {
  it('floors the unused share of the paid price', () => {
    // 20 cents paid, 20 of 30 days left => floor(20 * 20 / 30) = 13
    expect(remainingCreditCents(sub('advanced'), NOW)).toBe(13);
  });

  it.each([
    ['no row', null],
    ['free plan', sub('free')],
    ['permanent', sub('advanced', { periodEnd: null })],
    ['nothing paid', sub('advanced', { pricePaidCents: 0 })],
    ['already ended', sub('advanced', { periodEnd: NOW })],
  ])('is zero for %s', (_label, input) => {
    expect(remainingCreditCents(input, NOW)).toBe(0);
  });
});

describe('quoteOrder', () => {
  const base = { now: NOW, periods: 1 };

  it('quotes a new purchase at list price', () => {
    const quote = quoteOrder({ ...base, subscription: null, currentPlan: null, target: ADVANCED });
    expect(quote).toMatchObject({ action: 'new', listCents: 20, creditCents: 0, payableCents: 20 });
    expect(quote.newPeriodEnd).toBe(NOW + 30 * DAY_MS);
  });

  it('multiplies by periods', () => {
    const quote = quoteOrder({
      ...base,
      periods: 12,
      subscription: null,
      currentPlan: null,
      target: BASIC,
    });
    expect(quote.listCents).toBe(120);
    expect(quote.newPeriodEnd).toBe(NOW + 360 * DAY_MS);
  });

  it('renews the same plan by extending from the current end', () => {
    const current = sub('advanced');
    const quote = quoteOrder({
      ...base,
      subscription: current,
      currentPlan: ADVANCED,
      target: ADVANCED,
    });
    expect(quote.action).toBe('renew');
    expect(quote.newPeriodEnd).toBe((current.periodEnd as number) + 30 * DAY_MS);
  });

  it('refuses to renew a permanent grant', () => {
    expect(() =>
      quoteOrder({
        ...base,
        subscription: sub('advanced', { periodEnd: null }),
        currentPlan: ADVANCED,
        target: ADVANCED,
      }),
    ).toThrow(expect.objectContaining({ code: 'permanent_grant_no_renew' }));
  });

  it('credits the remaining value on an upgrade and never goes below one cent', () => {
    const quote = quoteOrder({
      ...base,
      subscription: sub('advanced'),
      currentPlan: ADVANCED,
      target: ENTERPRISE,
    });
    expect(quote).toMatchObject({ action: 'upgrade', creditCents: 13, payableCents: 37 });
    const huge = sub('advanced', { pricePaidCents: 10_000, periodEnd: NOW + 29 * DAY_MS });
    const capped = quoteOrder({
      ...base,
      subscription: huge,
      currentPlan: ADVANCED,
      target: ENTERPRISE,
    });
    expect(capped.payableCents).toBe(1);
  });

  it('forbids a downgrade inside a paid period', () => {
    expect(() =>
      quoteOrder({ ...base, subscription: sub('advanced'), currentPlan: ADVANCED, target: BASIC }),
    ).toThrow(DowngradeNotAllowedError);
  });

  it('treats an expired subscription as a new purchase', () => {
    const expired = sub('advanced', { periodEnd: NOW - 1 });
    const quote = quoteOrder({
      ...base,
      subscription: expired,
      currentPlan: ADVANCED,
      target: BASIC,
    });
    expect(quote.action).toBe('new');
  });

  it.each([0, 13, 1.5, -1, Number.NaN])('rejects periods %s', (periods) => {
    expect(() =>
      quoteOrder({ now: NOW, periods, subscription: null, currentPlan: null, target: BASIC }),
    ).toThrow(expect.objectContaining({ code: 'invalid_periods' }));
  });

  it('refuses the free plan and disabled plans', () => {
    expect(() =>
      quoteOrder({ ...base, subscription: null, currentPlan: null, target: FREE }),
    ).toThrow(PlanNotPurchasableError);
    expect(() =>
      quoteOrder({
        ...base,
        subscription: null,
        currentPlan: null,
        target: { ...BASIC, enabled: false },
      }),
    ).toThrow(BillingError);
  });
});

describe('isHigherTier', () => {
  it('compares prices, then sort order for equal prices (RV-9)', () => {
    expect(isHigherTier(ENTERPRISE, ADVANCED)).toBe(true);
    expect(isHigherTier(BASIC, ADVANCED)).toBe(false);
    const twin = plan('enterprise', 20, 3);
    expect(isHigherTier(twin, ADVANCED)).toBe(true);
    expect(isHigherTier(ADVANCED, twin)).toBe(false);
  });
});

describe('usage windows (RV-1)', () => {
  it('uses the UTC calendar month for free, expired and missing subscriptions', () => {
    expect(windowStartOf(null, NOW)).toBe(Date.UTC(2026, 10, 1));
    expect(windowStartOf(sub('free'), NOW)).toBe(Date.UTC(2026, 10, 1));
    expect(windowStartOf(sub('advanced', { periodEnd: NOW - 1 }), NOW)).toBe(monthStartUtc(NOW));
    expect(resetsAtOf(null, NOW)).toBe(Date.UTC(2026, 11, 1));
  });

  it('rolls a paid window every 30 days from period start, even for 12-period purchases', () => {
    const start = NOW - 65 * DAY_MS;
    const year = sub('basic', { periodStart: start, periodEnd: start + 360 * DAY_MS });
    expect(windowStartOf(year, NOW)).toBe(start + 2 * USAGE_CYCLE_DAYS * DAY_MS);
    expect(resetsAtOf(year, NOW)).toBe(start + 3 * USAGE_CYCLE_DAYS * DAY_MS);
  });

  it('keeps rolling for a permanent grant', () => {
    const start = NOW - 95 * DAY_MS;
    const permanent = sub('basic', { periodStart: start, periodEnd: null });
    expect(windowStartOf(permanent, NOW)).toBe(start + 3 * USAGE_CYCLE_DAYS * DAY_MS);
  });

  it('crosses a UTC month boundary and a UTC midnight correctly', () => {
    const lastMs = Date.UTC(2026, 10, 30, 23, 59, 59, 999);
    expect(windowStartOf(null, lastMs)).toBe(Date.UTC(2026, 10, 1));
    expect(windowStartOf(null, lastMs + 1)).toBe(Date.UTC(2026, 11, 1));
  });
});
