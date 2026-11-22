import { readBillingConfig } from './config';
import { findPendingOrder } from './orders';
import { listPlans, planFeatureLines } from './plans';
import { DAY_MS, isHigherTier, isActiveSubscription, resetsAtOf, windowStartOf } from './pricing';
import { resolveEntitlement } from './subscriptions';
import { limitsOfPlan } from './subscription-admin';
import { countActiveKeys, getUsage } from './usage';
import { toOrderView } from './views';
import type { BillingPlan, Entitlement, PlanId } from './types';

/** Read models for the member console and for `GET /api/v1/plan` (spec 5.7, 7.1, 7.2). */

export interface PlanCard {
  id: PlanId;
  name: { zh: string; en: string };
  description: { zh: string; en: string };
  priceCents: number;
  periodDays: number;
  highlight: boolean;
  purchasable: boolean;
  tier: BillingPlan['tier'];
  limits: ReturnType<typeof limitsOfPlan>;
  features: { zh: string[]; en: string[] };
}

export function toPlanCard(plan: BillingPlan): PlanCard {
  return {
    id: plan.id,
    name: { zh: plan.nameZh, en: plan.nameEn },
    description: { zh: plan.descriptionZh, en: plan.descriptionEn },
    priceCents: plan.priceCents,
    periodDays: plan.periodDays,
    highlight: plan.highlight,
    purchasable: plan.enabled && plan.priceCents > 0,
    tier: plan.tier,
    limits: limitsOfPlan(plan),
    features: planFeatureLines(plan),
  };
}

/** The public catalogue: no payment mode (RV-8), no internal fields. */
export function publicPlanCatalogue(): { plans: PlanCard[]; currency: 'CNY' } {
  return { plans: listPlans().map(toPlanCard), currency: 'CNY' };
}

function usageOf(userId: string, entitlement: Entitlement, now: number) {
  const counters = getUsage(userId, entitlement.windowStart);
  return {
    windowStart: entitlement.windowStart,
    resetsAt: resetsAtOf(entitlement.subscription, now),
    requests: counters.requests,
    inputTokens: counters.inputTokens,
    outputTokens: counters.outputTokens,
    activeKeys: countActiveKeys(userId),
  };
}

function actionsFor(entitlement: Entitlement, plans: BillingPlan[], now: number) {
  const { subscription, plan, exempt } = entitlement;
  const live = isActiveSubscription(subscription, now);
  const canUpgradeTo: PlanId[] = [];
  const downgradeBlocked: PlanId[] = [];
  for (const candidate of plans) {
    if (candidate.id === plan.id || candidate.id === 'free') {
      if (candidate.id === 'free' && live) downgradeBlocked.push('free');
      continue;
    }
    if (!candidate.enabled) continue;
    if (!live || isHigherTier(candidate, plan)) canUpgradeTo.push(candidate.id);
    else downgradeBlocked.push(candidate.id);
  }
  return {
    canRenew: !exempt && live && subscription?.periodEnd !== null,
    canUpgradeTo: exempt ? [] : canUpgradeTo,
    canCancel: !exempt && live,
    downgradeBlocked: exempt ? [] : downgradeBlocked,
  };
}

/** `GET /api/me/subscription` body. */
export function buildMySubscription(userId: string, now: number = Date.now()) {
  const entitlement = resolveEntitlement(userId, now);
  const { plan, subscription } = entitlement;
  const config = readBillingConfig();
  const pending = entitlement.exempt ? null : findPendingOrder(userId);
  const live = isActiveSubscription(subscription, now);
  const expiresIn = subscription?.periodEnd == null ? null : subscription.periodEnd - now;
  return {
    plan: {
      id: plan.id,
      name: { zh: plan.nameZh, en: plan.nameEn },
      tier: plan.tier,
      priceCents: plan.priceCents,
      periodDays: plan.periodDays,
    },
    subscription: {
      status: live ? 'active' : 'free',
      source: subscription?.source ?? null,
      periodStart: subscription?.periodStart ?? null,
      periodEnd: subscription?.periodEnd ?? null,
      daysLeft: expiresIn === null ? null : Math.max(0, Math.ceil(expiresIn / DAY_MS)),
      pricePaidCents: subscription?.pricePaidCents ?? 0,
    },
    usage: usageOf(userId, entitlement, now),
    payment: { mode: config.paymentMode, channels: config.zpay.channels },
    limits: limitsOfPlan(plan),
    exempt: entitlement.exempt,
    actions: actionsFor(entitlement, listPlans(), now),
    // The order only; a resumed payment reads `GET /api/me/orders/{id}` for the instructions.
    pendingOrder: pending ? toOrderView(pending) : null,
  };
}

/** Full usage snapshot of one user (window, reset time, counters, live keys), for the admin view. */
export function buildUsageSnapshot(userId: string, now: number = Date.now()) {
  return usageOf(userId, resolveEntitlement(userId, now), now);
}

/** The compact subscription state (`subscription` of the member view), for order answers. */
export function buildSubscriptionState(userId: string, now: number = Date.now()) {
  return buildMySubscription(userId, now).subscription;
}

/** `GET /api/v1/plan` body for an `ar-` key owner (`userId` null = system key). */
export function buildKeyPlanView(userId: string | null, now: number = Date.now()) {
  if (userId === null) {
    return {
      plan: null,
      period: { start: null, end: null },
      limits: zeroLimits(),
      usage: {
        windowStart: windowStartOf(null, now),
        resetsAt: resetsAtOf(null, now),
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        activeKeys: 0,
      },
      exempt: true,
    };
  }
  const entitlement = resolveEntitlement(userId, now);
  const { plan, subscription, exempt } = entitlement;
  return {
    plan: { id: plan.id, name: plan.nameEn, tier: plan.tier },
    period: { start: subscription?.periodStart ?? null, end: subscription?.periodEnd ?? null },
    limits: exempt ? zeroLimits() : limitsOfPlan(plan),
    usage: { ...usageOf(userId, entitlement, now), windowStart: windowStartOf(subscription, now) },
    exempt,
  };
}

function zeroLimits() {
  return { requests: 0, tokens: 0, rpm: 0, keys: 0, mediaQuotaPct: 0 };
}
