'use client';

import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ShieldAlert, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
} from '@/components/auth/messages';
import { getBillingOverview } from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { EventsTab } from '@/components/console/subscriptions/EventsTab';
import { GrantDialog } from '@/components/console/subscriptions/GrantDialog';
import { OrdersTab } from '@/components/console/subscriptions/OrdersTab';
import { OverviewStrip } from '@/components/console/subscriptions/OverviewStrip';
import { PlansTab } from '@/components/console/subscriptions/PlansTab';
import { SubscriptionDrawer } from '@/components/console/subscriptions/SubscriptionDrawer';
import {
  EMPTY_SUBSCRIPTION_FILTERS,
  type SubscriptionFilters,
} from '@/components/console/subscriptions/subscription-filters';
import { SubscriptionsTab } from '@/components/console/subscriptions/SubscriptionsTab';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const TAB_IDS = ['subscriptions', 'orders', 'plans', 'events'] as const;
type TabId = (typeof TAB_IDS)[number];

const TAB_KEYS: Readonly<Record<TabId, MessageKey>> = {
  subscriptions: 'billing.admin.tabs.subscriptions',
  orders: 'billing.admin.tabs.orders',
  plans: 'billing.admin.tabs.plans',
  events: 'billing.admin.tabs.events',
};

/** What the overview's "members at their limit" count opens. */
const EXHAUSTED_FILTERS: SubscriptionFilters = {
  ...EMPTY_SUBSCRIPTION_FILTERS,
  usage: 'exhausted',
};

const SETTINGS_HREF = '/console/settings';

/** The standing warning while anybody can "pay" with nothing: it never goes away on its own. */
export function MockModeBanner(): ReactNode {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      data-testid="mock-mode-banner"
      className={
        'flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/50 ' +
        'bg-[color:var(--warning-soft)] px-3 py-2.5'
      }
    >
      <p className="flex min-w-0 items-start gap-2 text-xs leading-5 text-text">
        <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
        <span>{t('billing.admin.mockBanner')}</span>
      </p>
      <Link
        href={SETTINGS_HREF}
        className="text-xs font-medium text-brand underline-offset-2 hover:underline"
      >
        {t('billing.admin.mockBannerAction')}
      </Link>
    </div>
  );
}

function AccessNotice(): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="px-6 py-10 text-center">
      <span
        className={
          'mx-auto flex h-11 w-11 items-center justify-center rounded-full border ' +
          'border-warning/40 bg-[color:var(--warning-soft)] text-warning'
        }
      >
        <ShieldAlert size={18} aria-hidden="true" />
      </span>
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
        {t(ADMIN_REQUIRED_TITLE_KEY)}
      </h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
      </p>
    </Card>
  );
}

function TabBar({ value, onChange, attention }: {
  value: TabId;
  onChange: (tab: TabId) => void;
  attention: number;
}): ReactNode {
  const { t } = useI18n();
  const items = TAB_IDS.map((id) => ({
    value: id,
    label: t(TAB_KEYS[id]),
    badge: id === 'orders' && attention > 0 ? attention : undefined,
  }));
  return (
    <>
      <div className="hidden sm:block">
        <Tabs
          variant="underline"
          size="md"
          items={items}
          value={value}
          onChange={onChange}
          label={t('billing.admin.tabs.label')}
        />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('billing.admin.tabs.label')}
          value={value}
          options={items.map((item) => ({ value: item.value, label: item.label }))}
          onChange={(event) => {
            onChange(event.target.value as TabId);
          }}
        />
      </div>
    </>
  );
}

function AdminSubscriptions(): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<TabId>('subscriptions');
  const [version, setVersion] = useState(0);
  const [exhaustedPreset, setExhaustedPreset] = useState(0);
  const [presetActive, setPresetActive] = useState(false);
  const [drawerUserId, setDrawerUserId] = useState<string | null>(null);
  const [isGranting, setIsGranting] = useState(false);
  const overview = useAdminQuery((signal) => getBillingOverview(signal), [version]);
  useSessionExpiryRedirect(overview.error);
  const bump = useCallback(() => {
    setVersion((current) => current + 1);
  }, []);
  const showExhausted = useCallback(() => {
    setExhaustedPreset((current) => current + 1);
    setPresetActive(true);
    setTab('subscriptions');
  }, []);
  const closeDrawer = useCallback(() => {
    setDrawerUserId(null);
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <p className="label-caps">{t('billing.admin.eyebrow')}</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">
          {t('billing.admin.pageTitle')}
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
          {t('billing.admin.description')}
        </p>
      </div>
      {overview.data?.mockModeOn === true ? <MockModeBanner /> : null}
      <OverviewStrip
        overview={overview.data}
        loading={overview.loading}
        onShowExhausted={showExhausted}
      />
      <TabBar
        value={tab}
        onChange={(next) => {
          setPresetActive(false);
          setTab(next);
        }}
        attention={overview.data?.ordersNeedingAttention ?? 0}
      />
      {tab === 'subscriptions' ? (
        <SubscriptionsTab
          key={presetActive ? exhaustedPreset : 0}
          version={version}
          initialFilters={presetActive ? EXHAUSTED_FILTERS : undefined}
          onManage={setDrawerUserId}
          onGrant={() => {
            setIsGranting(true);
          }}
        />
      ) : null}
      {tab === 'orders' ? (
        <OrdersTab version={version} onChanged={bump} onManage={setDrawerUserId} />
      ) : null}
      {tab === 'plans' ? <PlansTab version={version} onChanged={bump} /> : null}
      {tab === 'events' ? <EventsTab version={version} /> : null}
      <SubscriptionDrawer userId={drawerUserId} onClose={closeDrawer} onChanged={bump} />
      <GrantDialog
        open={isGranting}
        onClose={() => {
          setIsGranting(false);
        }}
        onGranted={() => {
          setIsGranting(false);
          toast.push({ title: t('billing.admin.toast.granted'), tone: 'success' });
          bump();
        }}
      />
    </div>
  );
}

/**
 * `/console/subscriptions`: the administrator's subscription management. Identity is resolved
 * before any admin request exists, so a guest or a member issues none; the nav entry is
 * `adminOnly` and this is the panel's own guarantee, not a second guess at the role.
 */
export function SubscriptionsPanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') return <LoadingBlock label={t('billing.admin.checkingAccess')} />;
  return auth.isAdmin ? <AdminSubscriptions /> : <AccessNotice />;
}
