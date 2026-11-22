/**
 * The administrator overview's payment-health card, revenue trend, "at the limit" counter and
 * CSV export links (spec 15.3 W2-5 / W2-6): the reader, the pure decisions and the markup.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  adminOrdersExportUrl,
  adminSubscriptionsExportUrl,
  buildAdminSubscriptionsQuery,
  type BillingOverview,
  type RevenueDay,
} from '@/components/console/api';
import { readOverview } from '@/components/console/api/billing-admin-shapes';
import { ExportCsvLink } from '@/components/console/subscriptions/ExportCsvLink';
import { OverviewStrip } from '@/components/console/subscriptions/OverviewStrip';
import {
  gatewayStateOf,
  paymentHealthState,
} from '@/components/console/subscriptions/health-state';
import {
  EMPTY_ORDER_FILTERS,
  EMPTY_SUBSCRIPTION_FILTERS,
  hasSubscriptionFilters,
  subscriptionFilterKey,
  toOrdersQuery,
  toSubscriptionsQuery,
} from '@/components/console/subscriptions/subscription-filters';
import {
  CHART_HEIGHT,
  buildTrendGeometry,
  scaleMaxCents,
  shortDay,
  trendTableRows,
  trendTotals,
} from '@/components/console/subscriptions/trend-chart';
import { renderWithLocale } from '../support/i18n';

const day = (date: string, realCents: number, mockCents: number, orders: number): RevenueDay => ({
  day: date,
  realCents,
  mockCents,
  orders,
});

const SERIES: RevenueDay[] = [
  day('2026-06-01', 0, 0, 0),
  day('2026-06-02', 20, 10, 2),
  day('2026-06-03', 0, 50, 1),
  day('2026-06-04', 10, 0, 1),
];

function overviewOf(patch: Partial<BillingOverview> = {}): BillingOverview {
  return {
    subscribersByPlan: { free: 3, basic: 2, advanced: 1, enterprise: 0 },
    expiringIn7d: 1,
    pendingOrders: 0,
    revenue30d: { realCents: 30, mockCents: 60, paidOrders: 4 },
    mockModeOn: false,
    usersWithoutSubscription: 3,
    ordersNeedingAttention: 0,
    health: {
      lastNotifyAt: null,
      lastGatewayOkAt: null,
      lastGatewayFailAt: null,
      lastGatewayFailReason: null,
      lateSettled7d: 0,
      exhaustedMembers: 0,
    },
    series30d: SERIES,
    ...patch,
  };
}

describe('readOverview tolerance', () => {
  it('fills nulls, zeros and an empty series for a server that predates W2-6', () => {
    const overview = readOverview({ subscribersByPlan: { basic: 1 }, mockModeOn: true });
    expect(overview.health).toEqual({
      lastNotifyAt: null,
      lastGatewayOkAt: null,
      lastGatewayFailAt: null,
      lastGatewayFailReason: null,
      lateSettled7d: 0,
      exhaustedMembers: 0,
    });
    expect(overview.series30d).toEqual([]);
  });

  it('reads the health block and keeps only well-formed days', () => {
    const overview = readOverview({
      health: {
        lastNotifyAt: 5,
        lastGatewayOkAt: 6,
        lastGatewayFailAt: 7,
        lastGatewayFailReason: 'ECONNREFUSED',
        lateSettled7d: 2,
        exhaustedMembers: 3,
      },
      series30d: [
        { day: '2026-06-02', realCents: 20, mockCents: 10, orders: 2 },
        { day: 'yesterday', realCents: 1 },
        'nonsense',
        { day: '2026-06-03', realCents: 'x' },
      ],
    });
    expect(overview.health).toMatchObject({
      lastNotifyAt: 5,
      exhaustedMembers: 3,
      lateSettled7d: 2,
    });
    expect(overview.series30d).toEqual([
      { day: '2026-06-02', realCents: 20, mockCents: 10, orders: 2 },
      { day: '2026-06-03', realCents: 0, mockCents: 0, orders: 0 },
    ]);
  });
});

describe('payment health decisions', () => {
  it('warns only when the last failure is newer than the last success', () => {
    const health = overviewOf().health;
    expect(gatewayStateOf(health)).toBe('unknown');
    expect(gatewayStateOf({ ...health, lastGatewayOkAt: 10 })).toBe('reachable');
    expect(gatewayStateOf({ ...health, lastGatewayOkAt: 10, lastGatewayFailAt: 9 })).toBe(
      'reachable',
    );
    expect(gatewayStateOf({ ...health, lastGatewayOkAt: 10, lastGatewayFailAt: 11 })).toBe(
      'unreachable',
    );
    expect(gatewayStateOf({ ...health, lastGatewayFailAt: 1 })).toBe('unreachable');
  });

  it('carries the failure reason only while unreachable', () => {
    const health = { ...overviewOf().health, lastGatewayFailReason: 'timed out' };
    const failing = paymentHealthState(
      overviewOf({ health: { ...health, lastGatewayFailAt: 9, lastGatewayOkAt: 5 } }),
    );
    expect(failing).toMatchObject({
      gateway: 'unreachable',
      failReason: 'timed out',
      gatewayAt: 9,
    });
    const recovered = paymentHealthState(
      overviewOf({ health: { ...health, lastGatewayFailAt: 5, lastGatewayOkAt: 9 } }),
    );
    expect(recovered).toMatchObject({ gateway: 'reachable', failReason: null, gatewayAt: 9 });
  });

  it('shows the "never received a callback" hint only for ZPay with real money paid', () => {
    expect(paymentHealthState(overviewOf()).showNoCallbackHint).toBe(true);
    expect(paymentHealthState(overviewOf({ mockModeOn: true })).showNoCallbackHint).toBe(false);
    const quiet = overviewOf({ revenue30d: { realCents: 0, mockCents: 60, paidOrders: 3 } });
    expect(paymentHealthState(quiet).showNoCallbackHint).toBe(false);
    const heard = overviewOf();
    heard.health.lastNotifyAt = 1;
    expect(paymentHealthState(heard).showNoCallbackHint).toBe(false);
  });
});

describe('trend chart geometry', () => {
  it('uses one scale for both series and draws no bar for a zero day', () => {
    expect(scaleMaxCents(SERIES)).toBe(50);
    const { bars, tickIndexes } = buildTrendGeometry(SERIES);
    expect(bars.map((bar) => `${bar.day}:${bar.kind}`)).toEqual([
      '2026-06-02:real',
      '2026-06-02:mock',
      '2026-06-03:mock',
      '2026-06-04:real',
    ]);
    const tallest = bars.find((bar) => bar.cents === 50);
    const half = bars.find((bar) => bar.cents === 20 && bar.kind === 'real');
    expect(tallest && half && half.height / tallest.height).toBeCloseTo(0.4, 5);
    expect(bars.every((bar) => bar.y + bar.height <= CHART_HEIGHT)).toBe(true);
    expect(tickIndexes).toEqual([0, 1, 3]);
  });

  it('never adds real and simulated money together', () => {
    expect(trendTotals(SERIES)).toEqual({ realCents: 30, mockCents: 60, orders: 4, activeDays: 3 });
  });

  it('lists only days with orders in the screen-reader table', () => {
    expect(trendTableRows(SERIES).map((row) => row.day)).toEqual([
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
    ]);
    expect(shortDay('2026-06-04')).toBe('06-04');
  });

  it('copes with an empty series', () => {
    expect(buildTrendGeometry([]).bars).toEqual([]);
    expect(scaleMaxCents([])).toBe(1);
  });
});

describe('overview markup', () => {
  const render = (overview: BillingOverview, locale: 'en' | 'zh-CN' = 'en') =>
    renderWithLocale(
      <OverviewStrip overview={overview} loading={false} onShowExhausted={() => {}} />,
      locale,
    );

  it('describes the chart for assistive tech and ships a data table', () => {
    const html = render(overviewOf());
    expect(html).toContain('role="img"');
    expect(html).toContain('Revenue over the last 30 days: real ¥0.30, simulated ¥0.60');
    expect(html).toContain('<div class="sr-only"><table>');
    expect(html).toContain('2026-06-03');
    expect(html).toContain('stroke-dasharray');
  });

  it('shows the simulated badge and no gateway claims in mock mode', () => {
    const html = render(overviewOf({ mockModeOn: true }));
    expect(html).toContain('data-testid="mock-badge"');
    expect(html).not.toContain('Reachable');
    expect(html).not.toContain('Test the connection');
  });

  it('says reachable / unreachable (never "payment OK") with the reason and a settings link', () => {
    const overview = overviewOf();
    overview.health = {
      ...overview.health,
      lastGatewayOkAt: 1,
      lastGatewayFailAt: 2,
      lastGatewayFailReason: 'the payment gateway is unreachable',
    };
    const html = render(overview);
    expect(html).toContain('Unreachable');
    expect(html).toContain('Last failure: the payment gateway is unreachable');
    expect(html).toContain('href="/console/settings"');
    expect(html).toContain('No callback has ever arrived');
    expect(html).not.toMatch(/payment ok|payments ok/i);
  });

  it('renders in Chinese with the same wording rule', () => {
    const html = render(overviewOf(), 'zh-CN');
    expect(html).toContain('网关');
    expect(html).not.toContain('支付正常');
  });

  it('makes the exhausted-members count a button only when it is above zero', () => {
    expect(render(overviewOf())).not.toContain('Show the');
    const overview = overviewOf();
    overview.health.exhaustedMembers = 4;
    const html = render(overview);
    expect(html).toContain('aria-label="Show the 4 members at their limit"');
  });
});

describe('CSV export links', () => {
  it('reproduces the current subscription filters, without paging', () => {
    const query = toSubscriptionsQuery(
      { plan: 'basic', status: 'active', q: ' ali ', usage: 'exhausted' },
      'cursor-9',
    );
    expect(adminSubscriptionsExportUrl(query)).toBe(
      '/api/admin/billing/subscriptions/export?plan=basic&status=active&q=ali&usage=exhausted',
    );
    expect(
      adminSubscriptionsExportUrl(toSubscriptionsQuery(EMPTY_SUBSCRIPTION_FILTERS, null)),
    ).toBe('/api/admin/billing/subscriptions/export');
  });

  it('reproduces the current order filters, without paging', () => {
    const query = toOrdersQuery(
      { ...EMPTY_ORDER_FILTERS, status: 'paid', provider: 'zpay', needsAttention: true, q: 'AR1' },
      'c',
    );
    expect(adminOrdersExportUrl(query)).toBe(
      '/api/admin/billing/orders/export?status=paid&provider=zpay&q=AR1&needsAttention=1',
    );
  });

  it('renders a download anchor with a polite live region', () => {
    const html = renderWithLocale(<ExportCsvLink href="/api/admin/billing/orders/export" />, 'en');
    expect(html).toContain('href="/api/admin/billing/orders/export"');
    expect(html).toContain('download');
    expect(html).toContain('Export CSV');
    expect(html).toContain('aria-live="polite"');
  });
});

describe('the usage=exhausted filter', () => {
  it('counts as an active filter, changes the list key and reaches the query', () => {
    const exhausted = { ...EMPTY_SUBSCRIPTION_FILTERS, usage: 'exhausted' as const };
    expect(hasSubscriptionFilters(exhausted)).toBe(true);
    expect(hasSubscriptionFilters(EMPTY_SUBSCRIPTION_FILTERS)).toBe(false);
    expect(subscriptionFilterKey(exhausted)).not.toBe(
      subscriptionFilterKey(EMPTY_SUBSCRIPTION_FILTERS),
    );
    expect(buildAdminSubscriptionsQuery(toSubscriptionsQuery(exhausted, null))).toBe(
      '?usage=exhausted&limit=25',
    );
  });
});

describe('markup helper sanity', () => {
  it('is plain static markup', () => {
    expect(renderToStaticMarkup(<span>ok</span>)).toBe('<span>ok</span>');
  });
});
