/**
 * The administrator tables' pure rules: filter state and the queries it builds, which buttons an
 * order row gets (spec 9.2), the drawer form's PATCH / POST bodies and the plan editor's
 * partial updates.
 */

import { describe, expect, it } from 'vitest';
import type { AdminOrderRow, AdminPlan, AdminSubscriptionRow } from '@/components/console/api';
import { buildAdminOrdersQuery, buildAdminSubscriptionsQuery } from '@/components/console/api';
import {
  EMPTY_ORDER_FILTERS,
  EMPTY_SUBSCRIPTION_FILTERS,
  SEARCH_MAX_LENGTH,
  adminOrderActions,
  hasOrderFilters,
  hasSubscriptionFilters,
  orderFilterKey,
  startOfDateInput,
  subscriptionFilterKey,
  toOrdersQuery,
  toSubscriptionsQuery,
} from '@/components/console/subscriptions/subscription-filters';
import {
  buildGrantInput,
  buildUpdatePatch,
  formValuesFromRow,
  type SubscriptionFormValues,
} from '@/components/console/subscriptions/subscription-form';
import {
  buildPlanPatch,
  draftOf,
  isDraftDirty,
  validateDraft,
} from '@/components/console/subscriptions/plan-form';
import { unresolvedOrderIds } from '@/components/console/subscriptions/event-copy';
import { dateInputToEpoch } from '@/components/console/billing/billing-format';
import { NOW, orderView } from './support/fixtures';

function adminOrder(overrides: Partial<AdminOrderRow> = {}): AdminOrderRow {
  return {
    ...orderView(),
    userId: 'u1',
    username: 'alice',
    tradeNo: null,
    needsAttention: false,
    fulfilledAt: null,
    notifiedAt: null,
    ...overrides,
  };
}

function row(overrides: Partial<AdminSubscriptionRow> = {}): AdminSubscriptionRow {
  return {
    userId: 'u1',
    username: 'alice',
    displayName: null,
    role: 'member',
    accountStatus: 'active',
    planId: 'basic',
    status: 'active',
    source: 'purchase',
    periodStart: NOW - 86_400_000,
    periodEnd: NOW + 20 * 86_400_000,
    daysLeft: 20,
    usage: { requests: 0, tokens: 0 },
    limits: { requests: 0, tokens: 0, rpm: 0, keys: 0, mediaQuotaPct: 100 },
    ...overrides,
  };
}

function plan(overrides: Partial<AdminPlan> = {}): AdminPlan {
  return {
    id: 'basic',
    nameZh: '基础版',
    nameEn: 'Basic',
    descriptionZh: '',
    descriptionEn: '',
    priceCents: 10,
    periodDays: 30,
    tier: 'standard',
    monthlyRequestLimit: 10_000,
    monthlyTokenLimit: 2_000_000,
    rpmLimit: 30,
    maxActiveKeys: 5,
    mediaQuotaPct: 100,
    highlight: false,
    enabled: true,
    sortOrder: 1,
    activeSubscribers: 4,
    ...overrides,
  };
}

describe('subscription filters', () => {
  it('knows when nothing is filtered, ignoring blank search text', () => {
    expect(hasSubscriptionFilters(EMPTY_SUBSCRIPTION_FILTERS)).toBe(false);
    expect(hasSubscriptionFilters({ ...EMPTY_SUBSCRIPTION_FILTERS, q: '   ' })).toBe(false);
    expect(hasSubscriptionFilters({ ...EMPTY_SUBSCRIPTION_FILTERS, plan: 'basic' })).toBe(true);
    expect(hasSubscriptionFilters({ ...EMPTY_SUBSCRIPTION_FILTERS, status: 'expiring' })).toBe(true);
  });

  it('builds a stable key so a list restarts exactly when the filters change', () => {
    const base = { ...EMPTY_SUBSCRIPTION_FILTERS, q: ' ali ' };
    expect(subscriptionFilterKey(base)).toBe(subscriptionFilterKey({ ...base, q: 'ali' }));
    expect(subscriptionFilterKey(base)).not.toBe(subscriptionFilterKey({ ...base, plan: 'basic' }));
  });

  it('turns filters into the documented query, capping the search text', () => {
    const query = toSubscriptionsQuery(
      { plan: 'advanced', status: 'permanent', q: ' alice ' },
      'cursor-1',
    );
    expect(buildAdminSubscriptionsQuery(query)).toBe(
      '?plan=advanced&status=permanent&q=alice&limit=25&cursor=cursor-1',
    );
    const long = toSubscriptionsQuery({ ...EMPTY_SUBSCRIPTION_FILTERS, q: 'x'.repeat(200) }, null);
    expect(long.q).toHaveLength(SEARCH_MAX_LENGTH);
  });
});

describe('order filters', () => {
  it('detects any active filter, including the "needs attention" toggle and dates', () => {
    expect(hasOrderFilters(EMPTY_ORDER_FILTERS)).toBe(false);
    for (const patch of [
      { status: 'paid' as const },
      { provider: 'zpay' as const },
      { q: 'AR2026' },
      { needsAttention: true },
      { from: '2026-11-01' },
      { to: '2026-11-30' },
    ]) {
      expect(hasOrderFilters({ ...EMPTY_ORDER_FILTERS, ...patch })).toBe(true);
    }
    expect(orderFilterKey(EMPTY_ORDER_FILTERS)).not.toBe(
      orderFilterKey({ ...EMPTY_ORDER_FILTERS, needsAttention: true }),
    );
  });

  it('covers whole days: from is local midnight, to is the end of the local day', () => {
    const from = startOfDateInput('2026-11-01');
    const to = dateInputToEpoch('2026-11-30');
    expect(from).not.toBeNull();
    expect(new Date(from ?? 0).getHours()).toBe(0);
    expect(new Date(to ?? 0).getHours()).toBe(23);
    expect(startOfDateInput('garbage')).toBeNull();
    const query = toOrdersQuery(
      { ...EMPTY_ORDER_FILTERS, needsAttention: true, from: '2026-11-01', to: '2026-11-30' },
      null,
    );
    expect(buildAdminOrdersQuery(query)).toContain('needsAttention=1');
    expect(buildAdminOrdersQuery(query)).toContain(`from=${from}`);
  });
});

describe('which buttons an order row gets (spec 9.2)', () => {
  it('re-queries only real-payment orders that are not settled yet (a cancelled one can still receive late money, W2-1)', () => {
    for (const status of ['pending', 'expired', 'failed', 'cancelled'] as const) {
      expect(adminOrderActions(adminOrder({ provider: 'zpay', status })).canRequery, status).toBe(true);
    }
    for (const status of ['paid', 'refunded'] as const) {
      expect(adminOrderActions(adminOrder({ provider: 'zpay', status })).canRequery, status).toBe(false);
    }
    expect(adminOrderActions(adminOrder({ provider: 'mock', status: 'pending' })).canRequery).toBe(false);
  });

  it('marks a refund only on a paid order', () => {
    expect(adminOrderActions(adminOrder({ status: 'paid' })).canMarkRefunded).toBe(true);
    for (const status of ['pending', 'failed', 'cancelled', 'expired', 'refunded'] as const) {
      expect(adminOrderActions(adminOrder({ status })).canMarkRefunded, status).toBe(false);
    }
  });
});

describe('the drawer form', () => {
  const values = (patch: Partial<SubscriptionFormValues> = {}): SubscriptionFormValues => ({
    ...formValuesFromRow(row()),
    ...patch,
  });

  it('starts a paid row on its own plan and end date, and a free user on "never expires"', () => {
    const paid = formValuesFromRow(row());
    expect(paid).toMatchObject({ planId: 'basic', isPermanent: false, extendDays: '' });
    expect(paid.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const free = formValuesFromRow(row({ planId: 'free', status: 'free', periodEnd: null }));
    expect(free).toMatchObject({ planId: 'basic', isPermanent: true });
  });

  it('has nothing to save for an untouched form', () => {
    expect(buildUpdatePatch(values(), row(), NOW)).toEqual({ ok: true, value: null });
  });

  it('sends only the changed plan, extension, usage reset and note', () => {
    const built = buildUpdatePatch(
      values({ planId: 'advanced', extendDays: '30', resetUsage: true, note: ' gift ' }),
      row(),
      NOW,
    );
    expect(built).toEqual({
      ok: true,
      value: { planId: 'advanced', extendDays: 30, resetUsage: true, note: 'gift' },
    });
  });

  it('turns "never expires" into periodEnd: null, and a new date into an instant', () => {
    expect(buildUpdatePatch(values({ isPermanent: true }), row(), NOW)).toEqual({
      ok: true,
      value: { periodEnd: null },
    });
    const dated = buildUpdatePatch(values({ endDate: '2027-01-15' }), row(), NOW);
    expect(dated.ok).toBe(true);
    if (dated.ok) expect(dated.value?.periodEnd).toBe(dateInputToEpoch('2027-01-15'));
  });

  it('never sends an end date and an extension together', () => {
    const built = buildUpdatePatch(values({ endDate: '2027-01-15', extendDays: '5' }), row(), NOW);
    expect(built).toEqual({ ok: false, problem: 'billing.admin.form.extendConflict' });
  });

  it('refuses a date in the past, a missing date and a bad extension before any request', () => {
    expect(buildUpdatePatch(values({ endDate: '2020-01-01' }), row(), NOW)).toEqual({
      ok: false,
      problem: 'billing.admin.form.endInPast',
    });
    expect(buildUpdatePatch(values({ endDate: '' }), row(), NOW)).toEqual({
      ok: false,
      problem: 'billing.admin.form.endRequired',
    });
    for (const bad of ['abc', '3651', '-3651', '1.5']) {
      expect(buildUpdatePatch(values({ extendDays: bad }), row(), NOW), bad).toEqual({
        ok: false,
        problem: 'billing.admin.form.extendInvalid',
      });
    }
    expect(buildUpdatePatch(values({ extendDays: '-30' }), row(), NOW)).toMatchObject({
      ok: true,
      value: { extendDays: -30 },
    });
    expect(buildUpdatePatch(values({ note: 'x'.repeat(201) }), row(), NOW)).toEqual({
      ok: false,
      problem: 'billing.admin.form.noteTooLong',
    });
  });

  it('builds the grant body, refusing the free plan and a past end', () => {
    const free = row({ planId: 'free', status: 'free', periodEnd: null });
    const base = formValuesFromRow(free);
    expect(buildGrantInput('u1', { ...base, planId: 'enterprise' }, NOW)).toEqual({
      ok: true,
      value: { userId: 'u1', planId: 'enterprise', periodEnd: null },
    });
    expect(buildGrantInput('u1', { ...base, planId: 'free' }, NOW)).toEqual({
      ok: false,
      problem: 'billing.admin.form.freePlan',
    });
    expect(
      buildGrantInput('u1', { ...base, isPermanent: false, endDate: '2020-01-01' }, NOW),
    ).toEqual({ ok: false, problem: 'billing.admin.form.endInPast' });
  });
});

describe('orders that need a person (spec 5.3.1)', () => {
  const event = (kind: string, orderId: string | null) => ({
    id: `${kind}-${orderId}`,
    userId: 'u1',
    username: 'alice',
    kind,
    fromPlan: null,
    toPlan: null,
    periodEnd: null,
    orderId,
    actor: 'system',
    detail: null,
    createdAt: NOW,
  });

  it('lists skipped orders that were not marked as handled, once each', () => {
    const events = [
      event('fulfillment_skipped', 'a'),
      event('fulfillment_skipped', 'b'),
      event('fulfillment_resolved', 'a'),
      event('fulfillment_skipped', 'b'),
      event('order_paid', 'c'),
      event('fulfillment_skipped', null),
    ];
    expect(unresolvedOrderIds(events)).toEqual(['b']);
  });
});

describe('the plan editor', () => {
  it('has no patch and a disabled save for an untouched plan', () => {
    const basic = plan();
    expect(buildPlanPatch(draftOf(basic), basic)).toEqual({});
    expect(isDraftDirty(draftOf(basic), basic)).toBe(false);
  });

  it('converts a typed price in yuan to integer cents and sends only what changed', () => {
    const basic = plan();
    const draft = { ...draftOf(basic), price: '0.15', rpmLimit: '60', highlight: true };
    expect(buildPlanPatch(draft, basic)).toEqual({ priceCents: 15, rpmLimit: 60, highlight: true });
    expect(isDraftDirty(draft, basic)).toBe(true);
  });

  it('never puts the free plan\'s price or availability into a patch', () => {
    const free = plan({ id: 'free', priceCents: 0, enabled: false, tier: 'basic' });
    const draft = { ...draftOf(free), price: '5', enabled: true, rpmLimit: '12' };
    expect(buildPlanPatch(draft, free)).toEqual({ rpmLimit: 12 });
    expect(validateDraft({ ...draftOf(free), price: 'junk' }, true).price).toBeUndefined();
  });

  it('mirrors the server bounds', () => {
    const basic = plan();
    const bad = (patch: Record<string, string>) =>
      validateDraft({ ...draftOf(basic), ...patch }, false);
    expect(bad({ price: '0.101' }).price).toBe('billing.admin.plans.errPrice');
    expect(bad({ price: '0' }).price).toBe('billing.admin.plans.errPrice');
    expect(bad({ price: '100000.01' }).price).toBe('billing.admin.plans.errPrice');
    expect(bad({ periodDays: '0' }).periodDays).toBe('billing.admin.plans.errPeriod');
    expect(bad({ periodDays: '367' }).periodDays).toBe('billing.admin.plans.errPeriod');
    expect(bad({ rpmLimit: '-1' }).rpmLimit).toBe('billing.admin.plans.errLimit');
    expect(bad({ monthlyTokenLimit: '2147483648' }).monthlyTokenLimit).toBe(
      'billing.admin.plans.errLimit',
    );
    expect(bad({ mediaQuotaPct: '0' }).mediaQuotaPct).toBe('billing.admin.plans.errMedia');
    expect(bad({ mediaQuotaPct: '10001' }).mediaQuotaPct).toBe('billing.admin.plans.errMedia');
    expect(bad({ nameEn: '   ' }).nameEn).toBe('billing.admin.plans.errName');
    expect(bad({})).toEqual({});
    expect(bad({ monthlyRequestLimit: '0' })).toEqual({});
  });
});
