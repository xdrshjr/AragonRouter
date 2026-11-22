/**
 * The member billing screens as markup: what a person (and a screen reader) is actually given.
 * Static render only - the behaviour behind the buttons is pinned in the state and client suites.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckoutConfirmStep } from '@/components/console/billing/CheckoutConfirmStep';
import { CheckoutResult } from '@/components/console/billing/CheckoutResult';
import { CurrentPlanCard } from '@/components/console/billing/CurrentPlanCard';
import { MockCashier } from '@/components/console/billing/MockCashier';
import { OrderHistory } from '@/components/console/billing/OrderHistory';
import { PlanGrid } from '@/components/console/billing/PlanGrid';
import { QrPayment } from '@/components/console/billing/QrPayment';
import {
  INITIAL_CHECKOUT,
  checkoutReducer,
  type CheckoutState,
} from '@/components/console/billing/checkout-state';
import type { OrderHistoryState } from '@/components/console/billing/use-billing';
import { renderWithLocale } from '../support/i18n';
import {
  CATALOG,
  NOW,
  mySubscription,
  orderView,
  planActions,
  subscriptionState,
} from './support/fixtures';

const noop = (): void => undefined;

describe('the current plan card', () => {
  const card = (data = mySubscription()) =>
    renderWithLocale(
      <CurrentPlanCard data={data} onRenew={noop} onUpgrade={noop} onCancel={noop} />,
      'en',
    );

  it('names the plan, its status, the end date and the days left', () => {
    const html = card();
    expect(html).toContain('Advanced');
    expect(html).toContain('Active');
    expect(html).toContain('days left: 21');
    expect(html).toContain('7,420 / 50,000');
    expect(html).toContain('1.21M / 10M');
    expect(html).toContain('3 / 10');
    expect(html).toContain('×2');
  });

  it('offers renew, upgrade and cancel for an active purchase', () => {
    const html = card();
    for (const label of ['Renew', 'Upgrade', 'Cancel subscription']) {
      expect(html).toContain(label);
    }
  });

  it('shows no renew or cancel for a permanent grant', () => {
    const html = card(
      mySubscription({
        subscription: subscriptionState({ source: 'admin', periodEnd: null, daysLeft: null }),
        actions: planActions({ canRenew: false, canCancel: false, canUpgradeTo: [] }),
      }),
    );
    expect(html).toContain('No end date');
    expect(html).not.toContain('Renew');
    expect(html).not.toContain('Cancel subscription');
  });

  it('warns in words as well as colour when the plan ends within three days', () => {
    const html = card(
      mySubscription({
        subscription: subscriptionState({ daysLeft: 2, periodEnd: NOW + 2 * 86_400_000 }),
      }),
    );
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain('Renew to keep your limits');
    expect(html).toContain('Expiring soon');
  });

  it('marks an exhausted meter on the card; the explanation is the quota banner (top-tier safe)', () => {
    const html = card(
      mySubscription({
        usage: { ...mySubscription().usage, requests: 50_000 },
      }),
    );
    expect(html).not.toContain('upgrade to keep going');
    expect(html).toContain('Limit reached');
  });

  it('reads in Chinese', () => {
    const html = renderWithLocale(
      <CurrentPlanCard data={mySubscription()} onRenew={noop} onUpgrade={noop} onCancel={noop} />,
      'zh-CN',
    );
    expect(html).toContain('高级版');
    expect(html).toContain('生效中');
    expect(html).toContain('续费');
  });
});

describe('the plan grid', () => {
  const grid = (data = mySubscription()) =>
    renderWithLocale(
      <PlanGrid
        plans={CATALOG}
        data={data}
        periods={1}
        onPeriodsChange={noop}
        onSelect={noop}
      />,
      'en',
    );

  it('shows four plans with exact prices and one recommended badge', () => {
    const html = grid();
    expect((html.match(/data-plan=/g) ?? []).length).toBe(4);
    for (const price of ['¥0.00', '¥0.10', '¥0.20', '¥0.50']) expect(html).toContain(price);
    expect((html.match(/Recommended/g) ?? []).length).toBe(1);
  });

  it('rings the current plan with a full-strength token, never ring-brand/25', () => {
    const html = grid();
    expect(html).toContain('data-current="true"');
    const current = /data-current="true" class="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(current).toContain('ring-1 ring-brand');
    expect(current).not.toContain('ring-brand/');
  });

  it('explains a blocked downgrade in text and marks the button aria-disabled', () => {
    const html = grid();
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('cannot move to a lower plan during a paid period');
    expect(html).toMatch(/aria-describedby="[^"]+"/);
  });

  it('words the other buttons after the action: upgrade for the dearer plan', () => {
    const html = grid();
    expect(html).toContain('Upgrade');
  });

  it('lets a free member buy, and labels the free plan as the current one', () => {
    const html = grid(
      mySubscription({
        plan: { id: 'free', name: { zh: '免费版', en: 'Free' }, tier: 'basic', priceCents: 0, periodDays: 30 },
        subscription: subscriptionState({ status: 'free', periodEnd: null, daysLeft: null }),
        actions: planActions({
          canRenew: false,
          canUpgradeTo: [],
          canCancel: false,
          downgradeBlocked: [],
        }),
      }),
    );
    expect((html.match(/>Buy</g) ?? []).length).toBe(3);
    expect(html).not.toContain('aria-disabled="true"');
  });

  it('offers a duration select with 1, 3, 6 and 12 periods', () => {
    const html = grid();
    for (const count of [1, 3, 6, 12]) expect(html).toContain(`${count} period(s)`);
  });
});

describe('checkout', () => {
  const confirming: CheckoutState = checkoutReducer(INITIAL_CHECKOUT, {
    type: 'open',
    planId: 'advanced',
  });
  const ready = checkoutReducer(confirming, {
    type: 'quoteReady',
    quote: {
      planId: 'advanced',
      periods: 1,
      action: 'upgrade',
      listCents: 50,
      creditCents: 13,
      payableCents: 37,
      newPeriodEnd: NOW + 30 * 86_400_000,
    },
  });

  it('shows the quote lines and the amount due in large figures, with the mock badge', () => {
    const html = renderWithLocale(
      <CheckoutConfirmStep
        plan={CATALOG[2] ?? null}
        state={ready}
        payment={{ mode: 'mock', channels: ['alipay', 'wxpay'] }}
        onPeriodsChange={noop}
        onPayTypeChange={noop}
      />,
      'en',
    );
    expect(html).toContain('¥0.50');
    expect(html).toContain('−¥0.13');
    expect(html).toContain('¥0.37');
    expect(html).toContain('data-testid="mock-badge"');
    expect(html).toContain('Simulated payment · no real charge');
    expect(html).not.toContain('Pay with');
  });

  it('offers the enabled channels as radios in real-payment mode, without the mock badge', () => {
    const html = renderWithLocale(
      <CheckoutConfirmStep
        plan={CATALOG[2] ?? null}
        state={ready}
        payment={{ mode: 'zpay', channels: ['wxpay'] }}
        onPeriodsChange={noop}
        onPayTypeChange={noop}
      />,
      'en',
    );
    expect(html).toContain('type="radio"');
    expect(html).toContain('WeChat Pay');
    expect(html).not.toContain('Alipay');
    expect(html).not.toContain('data-testid="mock-badge"');
  });

  it('says it is calculating while there is no quote yet', () => {
    const html = renderWithLocale(
      <CheckoutConfirmStep
        plan={null}
        state={confirming}
        payment={{ mode: 'mock', channels: [] }}
        onPeriodsChange={noop}
        onPayTypeChange={noop}
      />,
      'en',
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('Calculating the price');
  });

  it('renders the simulated cashier with its fixed badge and three actions', () => {
    const html = renderWithLocale(
      <MockCashier order={orderView()} busy={false} onSettle={async () => true} onCancel={noop} />,
      'en',
    );
    expect(html).toContain('data-testid="mock-badge"');
    expect(html).toContain('Simulate payment success');
    expect(html).toContain('Simulate payment failure');
    expect(html).toContain('Cancel order');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('AR20261122120000ABCDEFGH');
  });

  it('renders the QR step: image, polite status, safe external link and the paid hint', () => {
    const html = renderWithLocale(
      <QrPayment
        order={orderView({ provider: 'zpay', payType: 'alipay' })}
        pay={{
          kind: 'qr',
          qrCodeUrl: null,
          imgUrl: 'https://pay.example.com/qr.png',
          payUrl: 'https://pay.example.com/pay',
        }}
        polling="polling"
        isMobile={false}
        onKeepWaiting={noop}
      />,
      'en',
    );
    expect(html).toContain('<img');
    expect(html).toContain('src="https://pay.example.com/qr.png"');
    expect(html).toContain('alt="Payment QR code"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('Waiting for your payment');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('activated automatically');
  });

  it('never renders a javascript: link or image from the gateway', () => {
    const html = renderWithLocale(
      <QrPayment
        order={orderView({ provider: 'zpay' })}
        pay={{ kind: 'qr', qrCodeUrl: null, imgUrl: 'javascript:alert(1)', payUrl: 'javascript:alert(2)' }}
        polling="polling"
        isMobile
        onKeepWaiting={noop}
      />,
      'en',
    );
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('target="_blank"');
  });

  it('offers to keep waiting after the five-minute round', () => {
    const html = renderWithLocale(
      <QrPayment
        order={orderView({ provider: 'zpay' })}
        pay={{ kind: 'qr', qrCodeUrl: null, imgUrl: null, payUrl: null }}
        polling="timeout"
        isMobile={false}
        onKeepWaiting={noop}
      />,
      'en',
    );
    expect(html).toContain('No payment received yet');
    expect(html).toContain('Keep waiting');
  });

  it('words each result with an icon and a sentence, and names the new end date', () => {
    const settle = (status: 'paid' | 'failed' | 'cancelled' | 'expired'): string => {
      const state = checkoutReducer(
        checkoutReducer(confirming, {
          type: 'orderCreated',
          order: orderView(),
          pay: { kind: 'mock' },
        }),
        {
          type: 'orderSettled',
          order: orderView({
            status,
            provider: 'zpay',
            failureReason: status === 'failed' ? 'declined' : null,
          }),
          subscription: subscriptionState({ periodEnd: NOW + 30 * 86_400_000 }),
        },
      );
      return renderWithLocale(<CheckoutResult state={state} />, 'en');
    };
    expect(settle('paid')).toContain('Payment successful');
    expect(settle('paid')).toContain('Advanced is active until');
    expect(settle('failed')).toContain('Nothing was charged');
    expect(settle('failed')).toContain('declined');
    // a simulated order's fixed English reason is never shown (walkthrough: it leaked into zh)
    expect(
      renderWithLocale(
        <CheckoutResult
          state={checkoutReducer(INITIAL_CHECKOUT, {
            type: 'resume',
            order: orderView({ status: 'failed', provider: 'mock', failureReason: 'simulated payment failure' }),
            pay: null,
          })}
        />,
        'en',
      ),
    ).not.toContain('simulated payment failure');
    expect(settle('cancelled')).toContain('Order cancelled');
    expect(settle('expired')).toContain('Order expired');
    expect(settle('paid')).toContain('aria-live="polite"');
  });
});

describe('the order history', () => {
  const history = (patch: Partial<OrderHistoryState> = {}): OrderHistoryState => ({
    orders: [],
    loading: false,
    error: null,
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    loadMore: noop,
    refresh: noop,
    ...patch,
  });
  const render = (state: OrderHistoryState): string =>
    renderToStaticMarkup(
      <OrderHistory history={state} onContinue={noop} onCancel={noop} onReceipt={noop} />,
    );

  it('shows an empty state before the first order', () => {
    expect(render(history())).toContain('No orders yet');
  });

  it('lists amount, method and a status badge with text, and the pending actions', () => {
    const html = render(
      history({
        orders: [
          orderView({ id: 'a', status: 'pending', expiresAt: Date.now() + 60_000 }),
          orderView({ id: 'b', status: 'paid', outTradeNo: 'PAIDONE' }),
        ],
      }),
    );
    expect(html).toContain('Awaiting payment');
    expect(html).toContain('Paid');
    expect(html).toContain('¥0.20');
    expect(html).toContain('Continue payment');
    expect(html).toContain('Cancel order');
    expect(html).toContain('data-testid="mock-badge"');
    expect(html).toContain('<caption');
    expect(html).toContain('aria-label="Continue paying order AR20261122120000ABCDEFGH"');
    // The settled order has no action buttons of its own.
    expect((html.match(/Continue payment/g) ?? []).length).toBe(1);
  });

  it('reports a failed load where it happened, with a retry', () => {
    const html = render(history({ error: new (class extends Error { status = 500 })('boom') as never }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Orders could not be loaded');
    expect(html).toContain('Try again');
  });
});
