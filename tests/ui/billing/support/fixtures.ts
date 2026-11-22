/**
 * Fixtures of the billing UI suite: wire-shaped objects (integer cents, epoch milliseconds)
 * and the few builders every file needs.
 */

import type {
  MySubscription,
  OrderView,
  PlanActions,
  PlanCard,
  SubscriptionState,
} from '@/components/console/api';

/** A fixed "now" so every date and countdown in the suite is deterministic. */
export const NOW = Date.UTC(2026, 10, 22, 12, 0, 0);
export const DAY_MS = 86_400_000;

export function orderView(overrides: Partial<OrderView> = {}): OrderView {
  return {
    id: 'order-1',
    outTradeNo: 'AR20261122120000ABCDEFGH',
    planId: 'advanced',
    planName: { zh: '高级版', en: 'Advanced' },
    periods: 1,
    action: 'new',
    amountCents: 20,
    listCents: 20,
    creditCents: 0,
    provider: 'mock',
    payType: 'mock',
    status: 'pending',
    createdAt: NOW - 60_000,
    expiresAt: NOW + 30 * 60_000,
    paidAt: null,
    refundedAt: null,
    failureReason: null,
    tradeNo: null,
    delivery: 'not_applicable',
    paidLate: false,
    ...overrides,
  };
}

export function planCard(overrides: Partial<PlanCard> = {}): PlanCard {
  return {
    id: 'basic',
    name: { zh: '基础版', en: 'Basic' },
    description: { zh: '日常开发', en: 'Everyday development' },
    priceCents: 10,
    periodDays: 30,
    highlight: false,
    purchasable: true,
    tier: 'standard',
    limits: { requests: 10_000, tokens: 2_000_000, rpm: 30, keys: 5, mediaQuotaPct: 100 },
    features: { zh: ['每月 10,000 次请求'], en: ['10,000 requests per month'] },
    ...overrides,
  };
}

export const CATALOG: readonly PlanCard[] = [
  planCard({
    id: 'free',
    name: { zh: '免费版', en: 'Free' },
    priceCents: 0,
    purchasable: false,
    tier: 'basic',
    limits: { requests: 1000, tokens: 200_000, rpm: 10, keys: 2, mediaQuotaPct: 50 },
  }),
  planCard(),
  planCard({
    id: 'advanced',
    name: { zh: '高级版', en: 'Advanced' },
    priceCents: 20,
    highlight: true,
    tier: 'premium',
  }),
  planCard({
    id: 'enterprise',
    name: { zh: '企业版', en: 'Enterprise' },
    priceCents: 50,
    tier: 'premium',
  }),
];

export function subscriptionState(overrides: Partial<SubscriptionState> = {}): SubscriptionState {
  return {
    status: 'active',
    source: 'purchase',
    periodStart: NOW - 9 * DAY_MS,
    periodEnd: NOW + 21 * DAY_MS,
    daysLeft: 21,
    pricePaidCents: 20,
    ...overrides,
  };
}

export function planActions(overrides: Partial<PlanActions> = {}): PlanActions {
  return {
    canRenew: true,
    canUpgradeTo: ['enterprise'],
    canCancel: true,
    downgradeBlocked: ['basic', 'free'],
    ...overrides,
  };
}

/** The `GET /api/me/subscription` body of an advanced member (spec 7.2 example). */
export function mySubscription(overrides: Partial<MySubscription> = {}): MySubscription {
  return {
    plan: {
      id: 'advanced',
      name: { zh: '高级版', en: 'Advanced' },
      tier: 'premium',
      priceCents: 20,
      periodDays: 30,
    },
    subscription: subscriptionState(),
    usage: {
      windowStart: NOW - 9 * DAY_MS,
      resetsAt: NOW + 21 * DAY_MS,
      requests: 7420,
      inputTokens: 812_345,
      outputTokens: 402_110,
      activeKeys: 3,
    },
    payment: { mode: 'mock', channels: ['alipay', 'wxpay'] },
    limits: { requests: 50_000, tokens: 10_000_000, rpm: 60, keys: 10, mediaQuotaPct: 200 },
    exempt: false,
    actions: planActions(),
    pendingOrder: null,
    ...overrides,
  };
}
