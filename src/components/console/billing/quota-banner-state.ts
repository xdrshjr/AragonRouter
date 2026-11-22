import type { MySubscription, PlanCard, PlanId } from '@/components/console/api';
import { describeUsage, type UsageView } from '@/components/console/billing/usage-meter-state';

/**
 * What the quota banner says, decided without producing words (spec 15.3 W2-4).
 *
 * The worse of the two meters (requests, tokens) wins. Below 80% there is no banner; from 80%
 * a dismissible warning; at 100% a danger banner that cannot be dismissed, because calls are
 * already being refused.
 */
export type QuotaMeter = 'requests' | 'tokens';
export type QuotaBannerLevel = 'warning' | 'exhausted';

export interface QuotaBannerView {
  level: QuotaBannerLevel;
  meter: QuotaMeter;
  percent: number;
  /** When the window rolls over and the meters start again. */
  resetsAt: number;
  planId: PlanId;
  /** The member is on the highest plan they could buy: upgrading is not an answer. */
  isTopTier: boolean;
}

const DISMISS_PREFIX = 'billing.quota.dismissed';

const SEVERITY: Readonly<Record<UsageView['level'], number>> = {
  unlimited: 0,
  ok: 0,
  warning: 1,
  exhausted: 2,
};

/** No purchasable plan costs more than the current one (a permanent grant has no upgrade). */
export function isTopTierPlan(data: MySubscription, plans: readonly PlanCard[] | null): boolean {
  if (data.actions.canUpgradeTo.length > 0) return false;
  return !(plans ?? []).some((plan) => plan.purchasable && plan.priceCents > data.plan.priceCents);
}

function worseOf(
  requests: UsageView,
  tokens: UsageView,
): { meter: QuotaMeter; view: UsageView } | null {
  const requestSeverity = SEVERITY[requests.level];
  const tokenSeverity = SEVERITY[tokens.level];
  if (requestSeverity === 0 && tokenSeverity === 0) return null;
  const tokensWin =
    tokenSeverity > requestSeverity ||
    (tokenSeverity === requestSeverity && tokens.percent > requests.percent);
  return tokensWin ? { meter: 'tokens', view: tokens } : { meter: 'requests', view: requests };
}

/** The banner for a member, or `null` while nothing needs saying (or they are not limited). */
export function quotaBannerOf(
  data: MySubscription,
  plans: readonly PlanCard[] | null = null,
): QuotaBannerView | null {
  if (data.exempt) return null;
  const requests = describeUsage(data.usage.requests, data.limits.requests);
  const tokens = describeUsage(
    data.usage.inputTokens + data.usage.outputTokens,
    data.limits.tokens,
  );
  const worst = worseOf(requests, tokens);
  if (worst === null) return null;
  return {
    level: worst.view.level === 'exhausted' ? 'exhausted' : 'warning',
    meter: worst.meter,
    percent: worst.view.percent,
    resetsAt: data.usage.resetsAt,
    planId: data.plan.id,
    isTopTier: isTopTierPlan(data, plans),
  };
}

/** `billing.quota.dismissed:<planId>:<resetsAt>`: a dismissal lasts one cycle of one plan. */
export function dismissKeyOf(view: Pick<QuotaBannerView, 'planId' | 'resetsAt'>): string {
  return `${DISMISS_PREFIX}:${view.planId}:${view.resetsAt}`;
}

/** Whether the warning was dismissed this cycle. Storage trouble reads as "not dismissed". */
export function isQuotaDismissed(view: QuotaBannerView): boolean {
  if (view.level === 'exhausted') return false;
  try {
    return window.localStorage.getItem(dismissKeyOf(view)) === '1';
  } catch {
    return false;
  }
}

/** Remember a dismissal; returns false (and forgets) when storage is unavailable. */
export function rememberQuotaDismissal(view: QuotaBannerView): boolean {
  try {
    window.localStorage.setItem(dismissKeyOf(view), '1');
    return true;
  } catch {
    return false;
  }
}

/** The level the top-bar chip marks with a dot: `null` below 80%. */
export function quotaLevelOf(data: MySubscription): QuotaBannerLevel | null {
  return quotaBannerOf(data)?.level ?? null;
}
