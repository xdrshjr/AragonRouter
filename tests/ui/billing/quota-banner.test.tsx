/**
 * The quota banner (spec 15.3 W2-4): when it appears, which meter it names, what it offers on
 * the highest plan, and that unavailable storage never breaks it.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuotaBanner } from '@/components/console/billing/QuotaBanner';
import {
  dismissKeyOf,
  isQuotaDismissed,
  isTopTierPlan,
  quotaBannerOf,
  quotaLevelOf,
  rememberQuotaDismissal,
} from '@/components/console/billing/quota-banner-state';
import type { MySubscription } from '@/components/console/api';
import { renderWithLocale } from '../support/i18n';
import { CATALOG, mySubscription, planActions } from './support/fixtures';

/** A member whose request meter stands at `used` of `limit` and whose tokens are untouched. */
function withRequests(used: number, limit = 100, patch: Partial<MySubscription> = {}) {
  const base = mySubscription();
  return mySubscription({
    usage: { ...base.usage, requests: used, inputTokens: 0, outputTokens: 0 },
    limits: { ...base.limits, requests: limit, tokens: 1_000_000 },
    ...patch,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('quotaBannerOf', () => {
  it.each([
    [79, null],
    [80, 'warning'],
    [99, 'warning'],
    [100, 'exhausted'],
    [140, 'exhausted'],
  ] as const)('%i of 100 requests -> %s', (used, level) => {
    expect(quotaBannerOf(withRequests(used))?.level ?? null).toBe(level);
  });

  it('names the worse of the two meters', () => {
    const base = mySubscription();
    const tokensWorse = mySubscription({
      usage: { ...base.usage, requests: 85, inputTokens: 500, outputTokens: 500 },
      limits: { ...base.limits, requests: 100, tokens: 1000 },
    });
    expect(quotaBannerOf(tokensWorse)).toMatchObject({ level: 'exhausted', meter: 'tokens' });
    const requestsWorse = mySubscription({
      usage: { ...base.usage, requests: 100, inputTokens: 850, outputTokens: 0 },
      limits: { ...base.limits, requests: 100, tokens: 1000 },
    });
    expect(quotaBannerOf(requestsWorse)).toMatchObject({ level: 'exhausted', meter: 'requests' });
    const sameLevel = mySubscription({
      usage: { ...base.usage, requests: 81, inputTokens: 900, outputTokens: 0 },
      limits: { ...base.limits, requests: 100, tokens: 1000 },
    });
    expect(quotaBannerOf(sameLevel)).toMatchObject({ level: 'warning', meter: 'tokens' });
  });

  it('says nothing for unlimited plans and for exempt accounts', () => {
    const base = mySubscription();
    expect(quotaBannerOf(withRequests(999_999, 0))).toBeNull();
    expect(quotaBannerOf(withRequests(100, 100, { exempt: true }))).toBeNull();
    expect(
      quotaBannerOf({ ...base, limits: { ...base.limits, requests: 0, tokens: 0 } }),
    ).toBeNull();
  });

  it('carries the reset time and the plan', () => {
    const data = withRequests(90);
    expect(quotaBannerOf(data)).toMatchObject({
      resetsAt: data.usage.resetsAt,
      planId: 'advanced',
      percent: 90,
    });
  });
});

describe('the highest plan', () => {
  it('is top tier when no purchasable plan costs more and no upgrade is offered', () => {
    const enterprise = withRequests(100, 100, {
      plan: { ...mySubscription().plan, id: 'enterprise', priceCents: 50 },
      actions: planActions({ canUpgradeTo: [] }),
    });
    expect(isTopTierPlan(enterprise, CATALOG)).toBe(true);
    expect(quotaBannerOf(enterprise, CATALOG)?.isTopTier).toBe(true);
    expect(isTopTierPlan(withRequests(100), CATALOG)).toBe(false);
  });

  it('is not top tier while the catalog still holds a dearer purchasable plan', () => {
    const data = withRequests(100, 100, { actions: planActions({ canUpgradeTo: [] }) });
    expect(isTopTierPlan(data, CATALOG)).toBe(false);
    expect(isTopTierPlan(data, null)).toBe(true);
  });

  it('offers "ask an administrator" instead of an upgrade button', () => {
    const data = withRequests(100, 100, {
      plan: { ...mySubscription().plan, id: 'enterprise', priceCents: 50 },
      actions: planActions({ canUpgradeTo: [] }),
    });
    const html = renderWithLocale(
      <QuotaBanner data={data} plans={CATALOG} onUpgrade={vi.fn()} />,
      'en',
    );
    expect(html).toContain('highest plan');
    expect(html).toContain('Copy details for the administrator');
    expect(html).not.toContain('Upgrade plan');
  });
});

describe('the banner markup', () => {
  const render = (data: MySubscription, locale: 'en' | 'zh-CN' = 'en') =>
    renderWithLocale(<QuotaBanner data={data} plans={CATALOG} onUpgrade={vi.fn()} />, locale);

  it('renders nothing below 80%', () => {
    expect(render(withRequests(50))).toBe('');
  });

  it('warns with the percentage and the reset date, and can be dismissed', () => {
    const html = render(withRequests(85));
    expect(html).toContain('data-level="warning"');
    expect(html).toContain('85%');
    expect(html).toContain('Upgrade plan');
    expect(html).toContain('Dismiss');
  });

  it('is an alert that cannot be dismissed once the quota is used up', () => {
    const html = render(withRequests(100));
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-level="exhausted"');
    expect(html).toContain('429');
    expect(html).not.toContain('Dismiss');
  });

  it('speaks Chinese too', () => {
    expect(render(withRequests(85), 'zh-CN')).toContain('升级套餐');
  });
});

describe('dismissal storage', () => {
  const view = quotaBannerOf(withRequests(85));

  it('keys a dismissal by plan and cycle', () => {
    expect(view).not.toBeNull();
    if (view === null) return;
    expect(dismissKeyOf(view)).toBe(`billing.quota.dismissed:advanced:${view.resetsAt}`);
  });

  it('remembers a dismissal for the cycle but never for an exhausted quota', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
    const warning = quotaBannerOf(withRequests(85));
    const exhausted = quotaBannerOf(withRequests(100));
    if (warning === null || exhausted === null) throw new Error('expected banners');
    expect(isQuotaDismissed(warning)).toBe(false);
    expect(rememberQuotaDismissal(warning)).toBe(true);
    expect(isQuotaDismissed(warning)).toBe(true);
    rememberQuotaDismissal(exhausted);
    expect(isQuotaDismissed(exhausted)).toBe(false);
  });

  it('still renders and never throws when localStorage throws', () => {
    const boom = (): never => {
      throw new Error('storage blocked');
    };
    vi.stubGlobal('window', { localStorage: { getItem: boom, setItem: boom } });
    const warning = quotaBannerOf(withRequests(85));
    if (warning === null) throw new Error('expected a banner');
    expect(isQuotaDismissed(warning)).toBe(false);
    expect(rememberQuotaDismissal(warning)).toBe(false);
    const html = renderWithLocale(
      <QuotaBanner data={withRequests(85)} plans={CATALOG} onUpgrade={vi.fn()} />,
      'en',
    );
    expect(html).toContain('data-level="warning"');
  });

  it('treats a missing window (server render) as not dismissed', () => {
    vi.stubGlobal('window', undefined);
    const warning = quotaBannerOf(withRequests(85));
    if (warning === null) throw new Error('expected a banner');
    expect(isQuotaDismissed(warning)).toBe(false);
  });
});

describe('the top-bar level', () => {
  it('is null below 80%, warning from 80% and exhausted at 100%', () => {
    expect(quotaLevelOf(withRequests(10))).toBeNull();
    expect(quotaLevelOf(withRequests(80))).toBe('warning');
    expect(quotaLevelOf(withRequests(100))).toBe('exhausted');
  });
});
