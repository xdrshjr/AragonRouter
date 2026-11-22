import { DowngradeNotAllowedError, PlanNotPurchasableError, badRequest, conflict } from './errors';
import type { BillingPlan, OrderAction, Subscription } from './types';

/**
 * Pure pricing and usage-window arithmetic (spec 5.3). No IO, so every rule is table-testable.
 * Money is integer cents everywhere; the only place it becomes a decimal string is
 * {@link formatCents}, for ZPay and for display.
 */

export const DAY_MS = 86_400_000;
/** Length of one metering cycle of a paid subscription (RV-1). */
export const USAGE_CYCLE_DAYS = 30;
export const MIN_PERIODS = 1;
export const MAX_PERIODS = 12;

/** `10` -> `"0.10"`. */
export function formatCents(cents: number): string {
  const whole = Math.trunc(cents);
  const sign = whole < 0 ? '-' : '';
  const abs = Math.abs(whole);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

const MONEY_PATTERN = /^\d{1,9}(?:\.\d{1,2})?$/;

/**
 * Strict decimal-yuan to cents parser (B-6). `"0.1"` and `"0.10"` are both 10; anything that
 * is not plain digits with at most two decimals (exponents, signs, spaces, `"0.101"`) is
 * `null`, which a caller must treat as a mismatch.
 */
export function parseMoneyToCents(value: unknown): number | null {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Validate a `periods` value; throws the stable `invalid_periods` 400. */
export function assertPeriods(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw badRequest('invalid_periods', 'periods must be an integer');
  }
  if (value < MIN_PERIODS || value > MAX_PERIODS) {
    throw badRequest(
      'invalid_periods',
      `periods must be between ${MIN_PERIODS} and ${MAX_PERIODS}`,
    );
  }
  return value;
}

/** True when `sub` is a paid subscription that has not run out at `now`. */
export function isActiveSubscription(sub: Subscription | null, now: number): boolean {
  if (!sub || sub.planId === 'free') return false;
  return sub.periodEnd === null || sub.periodEnd > now;
}

/** Unused value of the current paid period, floored to whole cents. */
export function remainingCreditCents(sub: Subscription | null, now: number): number {
  if (!sub || sub.planId === 'free' || sub.periodEnd === null) return 0;
  if (sub.pricePaidCents <= 0 || sub.periodEnd <= now) return 0;
  const total = sub.periodEnd - sub.periodStart;
  if (total <= 0) return 0;
  return Math.floor((sub.pricePaidCents * (sub.periodEnd - now)) / total);
}

/**
 * "Higher tier" = higher current price; on equal prices the later `sortOrder` wins (RV-9),
 * so two plans an administrator priced identically are never a dead end.
 */
export function isHigherTier(target: BillingPlan, current: BillingPlan): boolean {
  if (target.priceCents !== current.priceCents) return target.priceCents > current.priceCents;
  return target.sortOrder > current.sortOrder;
}

export interface Quote {
  planId: BillingPlan['id'];
  periods: number;
  action: OrderAction;
  listCents: number;
  creditCents: number;
  payableCents: number;
  /** `null` is never returned: a quote always buys a finite period. */
  newPeriodEnd: number;
}

export interface QuoteInput {
  /** The user's live subscription (already expired-checked) or `null`. */
  subscription: Subscription | null;
  /** Plan of `subscription`; `null` when there is no active paid subscription. */
  currentPlan: BillingPlan | null;
  target: BillingPlan;
  /** Validated by {@link assertPeriods}; callers pass the raw value. */
  periods: unknown;
  now: number;
}

function assertPurchasable(target: BillingPlan): void {
  if (!target.enabled || target.priceCents <= 0) throw new PlanNotPurchasableError(target.id);
}

/**
 * Price an order against the user's current state (spec 5.3).
 *
 * @throws PlanNotPurchasableError, DowngradeNotAllowedError, BillingError (`invalid_periods`,
 *   `permanent_grant_no_renew`).
 */
export function quoteOrder(input: QuoteInput): Quote {
  const { subscription, currentPlan, target, now } = input;
  const periods = assertPeriods(input.periods);
  assertPurchasable(target);
  const listCents = target.priceCents * periods;
  const span = periods * target.periodDays * DAY_MS;
  const active = isActiveSubscription(subscription, now) && currentPlan !== null;
  const base = { planId: target.id, periods, listCents };

  if (!active || !subscription || !currentPlan) {
    return {
      ...base,
      action: 'new',
      creditCents: 0,
      payableCents: listCents,
      newPeriodEnd: now + span,
    };
  }
  if (subscription.planId === target.id) {
    if (subscription.periodEnd === null) {
      throw conflict('permanent_grant_no_renew', 'a permanent grant cannot be renewed');
    }
    return {
      ...base,
      action: 'renew',
      creditCents: 0,
      payableCents: listCents,
      newPeriodEnd: Math.max(now, subscription.periodEnd) + span,
    };
  }
  if (!isHigherTier(target, currentPlan)) throw new DowngradeNotAllowedError();
  const creditCents = Math.min(remainingCreditCents(subscription, now), listCents - 1);
  return {
    ...base,
    action: 'upgrade',
    creditCents,
    payableCents: listCents - creditCents,
    newPeriodEnd: now + span,
  };
}

/** First millisecond of the UTC month containing `now`. */
export function monthStartUtc(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** First millisecond of the UTC month after the one containing `now`. */
export function nextMonthStartUtc(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * Start of the metering window a subscription is in (RV-1). Free / expired / no row: the UTC
 * calendar month. Paid (including permanent grants): a rolling 30-day cycle from
 * `periodStart`. Every reader must call this instead of computing a window itself.
 */
export function windowStartOf(sub: Subscription | null, now: number): number {
  if (!isActiveSubscription(sub, now) || !sub) return monthStartUtc(now);
  const cycle = USAGE_CYCLE_DAYS * DAY_MS;
  const elapsed = Math.max(0, now - sub.periodStart);
  return sub.periodStart + Math.floor(elapsed / cycle) * cycle;
}

/** When the window that {@link windowStartOf} returns ends and usage starts again. */
export function resetsAtOf(sub: Subscription | null, now: number): number {
  if (!isActiveSubscription(sub, now) || !sub) return nextMonthStartUtc(now);
  return windowStartOf(sub, now) + USAGE_CYCLE_DAYS * DAY_MS;
}
