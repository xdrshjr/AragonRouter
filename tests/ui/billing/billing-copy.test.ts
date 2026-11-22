/**
 * The decision tables of the member billing page: status words, badge colours, what each plan
 * card offers, which order rows get which buttons, and how an error code becomes a sentence.
 */

import { describe, expect, it } from 'vitest';
import {
  ApiError,
  ORDER_STATUSES,
  PLAN_IDS,
  SESSION_EXPIRED_MESSAGE,
  type PlanCard,
} from '@/components/console/api';
import {
  ACTION_KEYS,
  ERROR_CODE_KEYS,
  EXPIRY_REMINDER_DAYS,
  ORDER_STATUS_KEYS,
  ORDER_STATUS_TONES,
  PLAN_KEYS,
  STATUS_KEYS,
  STATUS_TONES,
  describeBillingError,
  displayStatusOf,
  orderRowActions,
  reminderOf,
  resolvePlanCta,
} from '@/components/console/billing/billing-copy';
import {
  centsToYuanText,
  dateInputToEpoch,
  formatCents,
  formatCountdown,
  formatMultiplier,
  formatTokenCount,
  parseYuanToCents,
  pickFeatures,
  pickLocalized,
  safeHttpUrl,
} from '@/components/console/billing/billing-format';
import { en as enDictionary } from '@/i18n/messages/en';
import { zhCN } from '@/i18n/messages/zh-CN';
import { en, zh } from '../support/i18n';
import {
  CATALOG,
  NOW,
  mySubscription,
  orderView,
  planActions,
  subscriptionState,
} from './support/fixtures';

function plan(id: PlanCard['id']): PlanCard {
  const found = CATALOG.find((card) => card.id === id);
  if (!found) throw new Error(`no ${id} in the catalog`);
  return found;
}

describe('the status badge', () => {
  it('shows active, free and expired as the server says them', () => {
    expect(displayStatusOf(subscriptionState({ daysLeft: 30 }))).toBe('active');
    expect(displayStatusOf(subscriptionState({ status: 'free', periodEnd: null }))).toBe('free');
    expect(displayStatusOf(subscriptionState({ status: 'expired' }))).toBe('expired');
  });

  it('derives "expiring" within seven days, but never for a plan without an end', () => {
    expect(displayStatusOf(subscriptionState({ daysLeft: EXPIRY_REMINDER_DAYS }))).toBe(
      'expiring',
    );
    expect(displayStatusOf(subscriptionState({ daysLeft: EXPIRY_REMINDER_DAYS + 1 }))).toBe(
      'active',
    );
    expect(displayStatusOf(subscriptionState({ daysLeft: 2, periodEnd: null }))).toBe('active');
  });

  it('gives every state a word in both languages and a named tone', () => {
    for (const status of ['active', 'free', 'expiring', 'expired'] as const) {
      expect(en(STATUS_KEYS[status]).length).toBeGreaterThan(0);
      expect(zh(STATUS_KEYS[status])).not.toBe(en(STATUS_KEYS[status]));
    }
    expect(STATUS_TONES).toEqual({
      active: 'success',
      free: 'neutral',
      expiring: 'warning',
      expired: 'danger',
    });
  });

  it('covers every order status with a key and a tone', () => {
    for (const status of ORDER_STATUSES) {
      expect(ORDER_STATUS_KEYS[status]).toMatch(/^billing\.orderStatus\./);
      expect(ORDER_STATUS_TONES[status]).toBeTruthy();
    }
    expect(en(ORDER_STATUS_KEYS.pending)).toBe('Awaiting payment');
    expect(zh(ORDER_STATUS_KEYS.paid)).toBe('已支付');
  });

  it('words the button after the quote action', () => {
    expect(en(ACTION_KEYS.new)).toBe('Buy');
    expect(en(ACTION_KEYS.renew)).toBe('Renew');
    expect(en(ACTION_KEYS.upgrade)).toBe('Upgrade');
  });
});

describe('the expiry reminder', () => {
  it('is an info bar within 7 days and a warning within 3', () => {
    expect(reminderOf(subscriptionState({ daysLeft: 8 }))).toBeNull();
    expect(reminderOf(subscriptionState({ daysLeft: 7 }))).toEqual({ days: 7, tone: 'info' });
    expect(reminderOf(subscriptionState({ daysLeft: 4 }))).toEqual({ days: 4, tone: 'info' });
    expect(reminderOf(subscriptionState({ daysLeft: 3 }))).toEqual({ days: 3, tone: 'warning' });
    expect(reminderOf(subscriptionState({ daysLeft: 0 }))).toEqual({ days: 0, tone: 'warning' });
  });

  it('says nothing for a free plan, a permanent grant or a missing count', () => {
    expect(reminderOf(subscriptionState({ status: 'free', daysLeft: 1 }))).toBeNull();
    expect(reminderOf(subscriptionState({ periodEnd: null, daysLeft: 1 }))).toBeNull();
    expect(reminderOf(subscriptionState({ daysLeft: null }))).toBeNull();
  });
});

describe('what a plan card offers', () => {
  const advanced = mySubscription();
  const context = {
    currentPlanId: advanced.plan.id,
    currentPriceCents: advanced.plan.priceCents,
    actions: advanced.actions,
  };

  it('marks the current plan and offers renewal only where the server allows it', () => {
    expect(resolvePlanCta(plan('advanced'), context)).toEqual({ kind: 'current', canRenew: true });
    const permanent = { ...context, actions: planActions({ canRenew: false }) };
    expect(resolvePlanCta(plan('advanced'), permanent)).toEqual({
      kind: 'current',
      canRenew: false,
    });
  });

  it('offers an upgrade the server lists and blocks a downgrade it lists', () => {
    expect(resolvePlanCta(plan('enterprise'), context)).toEqual({ kind: 'upgrade' });
    const blocked = { kind: 'blocked', reason: 'downgrade' };
    expect(resolvePlanCta(plan('basic'), context)).toEqual(blocked);
    expect(resolvePlanCta(plan('free'), context)).toEqual(blocked);
  });

  it('falls back to comparing prices only for a plan neither list mentions', () => {
    const bare = { ...context, actions: planActions({ canUpgradeTo: [], downgradeBlocked: [] }) };
    expect(resolvePlanCta(plan('enterprise'), bare)).toEqual({ kind: 'upgrade' });
    expect(resolvePlanCta(plan('basic'), bare)).toEqual({ kind: 'blocked', reason: 'downgrade' });
  });

  it('lets a free member buy any purchasable plan and never the free one', () => {
    const free = {
      currentPlanId: 'free' as const,
      currentPriceCents: 0,
      actions: planActions({
        canRenew: false,
        canUpgradeTo: [],
        canCancel: false,
        downgradeBlocked: [],
      }),
    };
    expect(resolvePlanCta(plan('basic'), free)).toEqual({ kind: 'buy' });
    expect(resolvePlanCta(plan('enterprise'), free)).toEqual({ kind: 'buy' });
    expect(resolvePlanCta(plan('free'), free)).toEqual({ kind: 'current', canRenew: false });
  });

  it('shows a plan that is not for sale as unavailable', () => {
    const closed = { ...plan('basic'), purchasable: false };
    const free = { ...context, currentPlanId: 'free' as const, currentPriceCents: 0 };
    expect(resolvePlanCta(closed, free)).toEqual({ kind: 'unavailable' });
  });
});

describe('order rows', () => {
  it('lets a pending order be continued until it expires and cancelled throughout', () => {
    const order = orderView();
    expect(orderRowActions(order, NOW)).toEqual({ canContinue: true, canCancel: true });
    expect(orderRowActions(order, order.expiresAt)).toEqual({
      canContinue: false,
      canCancel: true,
    });
  });

  it('offers nothing on a settled order', () => {
    for (const status of ['paid', 'failed', 'cancelled', 'expired', 'refunded'] as const) {
      expect(orderRowActions(orderView({ status }), NOW)).toEqual({
        canContinue: false,
        canCancel: false,
      });
    }
  });
});

describe('error codes', () => {
  it('has a sentence for each of the 24 stable codes, in both languages', () => {
    const codes = Object.keys(ERROR_CODE_KEYS);
    expect(codes).toHaveLength(24);
    for (const code of codes) {
      const key = ERROR_CODE_KEYS[code];
      expect(key, code).toBeDefined();
      if (key === undefined) continue;
      expect(enDictionary[key as keyof typeof enDictionary], code).toBeTruthy();
      expect(zhCN[key], code).toMatch(/[一-鿿]/);
    }
  });

  it('uses the stable wording for a gateway outage, and says nothing was charged', () => {
    const error = new ApiError('502 upstream', 502, 'http', {
      code: 'payment_gateway_unavailable',
    });
    expect(describeBillingError(zh, error)).toBe('支付通道暂时不可用，请稍后重试，未产生扣款。');
    expect(describeBillingError(en, error)).toContain('You have not been charged');
  });

  it('falls back to the transport message, translating the session sentence', () => {
    expect(describeBillingError(en, new ApiError('Something odd', 500))).toBe('Something odd');
    expect(describeBillingError(zh, new ApiError(SESSION_EXPIRED_MESSAGE, 401))).not.toBe(
      SESSION_EXPIRED_MESSAGE,
    );
    expect(describeBillingError(en, 'not an error')).toBe(en('billing.error.generic'));
  });

  it('names every plan', () => {
    for (const id of PLAN_IDS) expect(en(PLAN_KEYS[id]).length).toBeGreaterThan(0);
  });
});

describe('money and dates', () => {
  it('formats integer cents without floating point', () => {
    expect(formatCents(0)).toBe('¥0.00');
    expect(formatCents(10)).toBe('¥0.10');
    expect(formatCents(20)).toBe('¥0.20');
    expect(formatCents(123_450)).toBe('¥1,234.50');
    expect(formatCents(-5)).toBe('¥0.00');
    expect(formatCents(Number.NaN)).toBe('¥0.00');
  });

  it('parses a typed price strictly: two decimals at most, digits only', () => {
    expect(parseYuanToCents('0.1')).toBe(10);
    expect(parseYuanToCents('0.10')).toBe(10);
    expect(parseYuanToCents(' 1 ')).toBe(100);
    expect(parseYuanToCents('0.50')).toBe(50);
    for (const bad of ['', '0.101', '1e2', '-1', '+1', '1,5', 'abc', '.5']) {
      expect(parseYuanToCents(bad), bad).toBeNull();
    }
    expect(centsToYuanText(10)).toBe('0.10');
    expect(centsToYuanText(123_450)).toBe('1234.50');
  });

  it('abbreviates token counts and multipliers the way people say them', () => {
    expect(formatTokenCount(7420)).toBe('7,420');
    expect(formatTokenCount(1_214_455)).toBe('1.21M');
    expect(formatTokenCount(10_000_000)).toBe('10M');
    expect(formatMultiplier(200)).toBe('×2');
    expect(formatMultiplier(50)).toBe('×0.5');
    expect(formatMultiplier(0)).toBe('×1');
  });

  it('turns a date input into the end of that local day', () => {
    const end = dateInputToEpoch('2026-12-22');
    expect(end).not.toBeNull();
    expect(new Date(end ?? 0).getHours()).toBe(23);
    expect(dateInputToEpoch('22/12/2026')).toBeNull();
  });

  it('counts down as mm:ss and never goes negative', () => {
    expect(formatCountdown(29 * 60_000 + 59_000)).toBe('29:59');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-5000)).toBe('00:00');
  });

  it('picks catalog copy by language and refuses a non-http payment link', () => {
    const card = plan('basic');
    expect(pickLocalized(card.name, 'zh-CN')).toBe('基础版');
    expect(pickLocalized(card.name, 'en')).toBe('Basic');
    expect(pickFeatures(card, 'en')).toEqual(['10,000 requests per month']);
    expect(safeHttpUrl('https://pay.example.com/qr.png')).toBe('https://pay.example.com/qr.png');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,x')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});
