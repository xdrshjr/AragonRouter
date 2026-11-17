'use client';

import { useState, type ReactNode } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useAuth } from '@/components/auth/auth-context';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
} from '@/components/auth/messages';
import { isUnauthorized } from '@/components/console/api';
import type { CapabilityId } from '@/components/console/capability-types';
import {
  matrixActionsFor,
  providerActionsFor,
} from '@/components/console/capabilities/capability-actions';
import { TAB_KEYS, describeFailure } from '@/components/console/capabilities/capability-copy';
import {
  TAB_IDS,
  isFirstRun,
  summarizeOverview,
  type OverviewSummary,
  type TabId,
} from '@/components/console/capabilities/capability-state';
import { ActivityTab } from '@/components/console/capabilities/ActivityTab';
import { AssetsTab } from '@/components/console/capabilities/AssetsTab';
import { CapabilityMatrix } from '@/components/console/capabilities/CapabilityMatrix';
import { CapabilityOverlays } from '@/components/console/capabilities/CapabilityOverlays';
import { JobsTab } from '@/components/console/capabilities/JobsTab';
import { OnboardingCard } from '@/components/console/capabilities/OnboardingCard';
import { ProviderList } from '@/components/console/capabilities/ProviderList';
import { QuotasTab } from '@/components/console/capabilities/QuotasTab';
import {
  useCapabilitiesPage,
  type CapabilitiesPage,
} from '@/components/console/capabilities/use-capabilities-page';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a guest or a member sees instead of the page: who may use it, and how to get in. */
function AccessNotice(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  return (
    <Card className="px-6 py-10 text-center">
      <span
        className={
          'mx-auto flex h-11 w-11 items-center justify-center rounded-full ' +
          'border border-warning/40 bg-[color:var(--warning-soft)] text-warning'
        }
      >
        <ShieldAlert size={18} aria-hidden="true" />
      </span>
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">
        {t(ADMIN_REQUIRED_TITLE_KEY)}
      </h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {auth.isGuest ? t('capability.access.guest') : t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
      </p>
      <div className="mt-5 flex justify-center">
        <Button
          variant="primary"
          onClick={() => {
            auth.openLogin('login');
          }}
        >
          {auth.isGuest ? t('shell.signIn') : t('shell.signInOther')}
        </Button>
      </div>
    </Card>
  );
}

/**
 * `/console/capabilities` - the media capability console (spec 9.2).
 *
 * Identity comes from `useAuth()` only and is checked before any querying component exists: a
 * guest is asked to sign in, a `member` is told an administrator is required, and neither
 * issues a request to `/api/admin/**`. The shell already masks this page (the nav entry is
 * `adminOnly`); this is the panel's own guarantee, not a second guess at the role.
 */
export function CapabilitiesPanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') {
    return <LoadingBlock label={t('capability.state.checkingAccess')} />;
  }
  return auth.isAdmin ? <CapabilitiesAdminPanel /> : <AccessNotice />;
}

interface TabBarProps {
  value: TabId;
  onChange: (tab: TabId) => void;
}

/** Six tabs from 640 px up; below that they fold into one drop-down. */
function TabBar({ value, onChange }: TabBarProps): ReactNode {
  const { t } = useI18n();
  const items = TAB_IDS.map((id) => ({ value: id, label: t(TAB_KEYS[id]) }));
  return (
    <>
      <div className="hidden sm:block">
        <Tabs
          variant="underline"
          size="md"
          label={t('capability.tab.label')}
          value={value}
          onChange={onChange}
          items={items}
        />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('capability.tab.more')}
          value={value}
          options={items}
          onChange={(event) => {
            onChange(event.target.value as TabId);
          }}
        />
      </div>
    </>
  );
}

interface PageHeaderProps {
  summary: OverviewSummary;
  isFetching: boolean;
  onRefresh: () => void;
}

/** The title, the one-line overview (`N ready - M need attention`) and the refresh button. */
function PageHeader({ summary, isFetching, onRefresh }: PageHeaderProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="label-caps">{t('capability.page.eyebrow')}</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">
          {t('capability.page.title')}
        </h2>
        <p className="mt-1 text-xs leading-5 text-muted" aria-live="polite">
          {t('capability.page.summary', { ready: summary.ready, attention: summary.attention })}
        </p>
      </div>
      <Button
        variant="secondary"
        size="sm"
        loading={isFetching}
        loadingLabel={t('common.state.loading')}
        leftIcon={<RefreshCw size={13} aria-hidden="true" />}
        onClick={onRefresh}
      >
        {t('capability.page.refresh')}
      </Button>
    </div>
  );
}

/** The overview tab: the onboarding card while nothing is set up, then the matrix. */
function OverviewTab({ page, isNarrow }: { page: CapabilitiesPage; isNarrow: boolean }): ReactNode {
  return (
    <div className="space-y-4">
      {isFirstRun(page.rows) ? (
        <OnboardingCard
          onStart={() => {
            page.setOverlay({ kind: 'createProvider', capabilityId: null });
          }}
        />
      ) : null}
      <CapabilityMatrix
        capabilities={page.rows}
        narrow={isNarrow}
        pendingIds={page.capabilityWrites.pendingIds}
        isEnabled={page.capabilityWrites.isEnabled}
        actions={matrixActionsFor(page)}
      />
    </div>
  );
}

/** The body of the chosen tab; only the chosen one is mounted, so its queries run lazily. */
function TabBody({ tab, page, isNarrow }: {
  tab: TabId;
  page: CapabilitiesPage;
  isNarrow: boolean;
}): ReactNode {
  const now = useNow();
  const [filter, setFilter] = useState<CapabilityId | 'all'>('all');
  switch (tab) {
    case 'overview':
      return <OverviewTab page={page} isNarrow={isNarrow} />;
    case 'providers':
      return (
        <ProviderList
          capabilities={page.rows}
          providers={page.upstreams}
          presets={page.presets.data ?? []}
          filter={filter}
          onFilterChange={setFilter}
          now={now}
          pendingIds={page.providerWrites.pendingIds}
          actions={providerActionsFor(page)}
        />
      );
    case 'jobs':
      return <JobsTab />;
    case 'quotas':
      return (
        <QuotasTab capabilities={page.rows} onSaveDefault={page.capabilityWrites.saveLimit} />
      );
    case 'assets':
      return <AssetsTab />;
    case 'activity':
      return <ActivityTab capabilities={page.rows} providers={page.upstreams} />;
  }
}

/**
 * The administrator view: the header, the tabs and the single overlay. Every write goes
 * through the typed client and the lists are refetched after it, so the screen shows what is
 * stored, not what this tab hoped for.
 */
function CapabilitiesAdminPanel(): ReactNode {
  const { t } = useI18n();
  const isNarrow = useCardLayout();
  const page = useCapabilitiesPage();
  const [tab, setTab] = useState<TabId>('overview');
  const { capabilities, providers } = page;

  if (capabilities.loading) return <LoadingBlock label={t('capability.state.loading')} />;
  if (capabilities.error !== null && !isUnauthorized(capabilities.error)) {
    return (
      <ErrorState
        title={t('capability.error.loadTitle')}
        message={describeFailure(t, capabilities.error, 'capability.error.load')}
        action={
          <Button size="sm" variant="secondary" onClick={page.refreshAll}>
            {t('capability.error.retry')}
          </Button>
        }
      />
    );
  }
  return (
    <div className="space-y-4">
      <PageHeader
        summary={summarizeOverview(page.rows)}
        isFetching={capabilities.fetching || providers.fetching}
        onRefresh={page.refreshAll}
      />
      <TabBar value={tab} onChange={setTab} />
      <TabBody tab={tab} page={page} isNarrow={isNarrow} />
      <CapabilityOverlays
        overlay={page.overlay}
        capabilities={page.rows}
        providers={page.upstreams}
        presets={page.presets.data ?? []}
        onOverlayChange={page.setOverlay}
        onChanged={page.refreshAll}
        onDeleteProvider={page.providerWrites.remove}
      />
    </div>
  );
}
