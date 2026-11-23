'use client';

import { RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/components/auth/auth-context';
import {
  ADMIN_REQUIRED_DESCRIPTION_KEY,
  ADMIN_REQUIRED_TITLE_KEY,
} from '@/components/auth/messages';
import { isUnauthorized } from '@/components/console/api';
import { ActivityTab } from '@/components/console/intelligence/ActivityTab';
import { BreakerBadge } from '@/components/console/intelligence/BreakerBadge';
import { CapabilityTab } from '@/components/console/intelligence/capability/CapabilityTab';
import { FastModelTab } from '@/components/console/intelligence/FastModelTab';
import { GuidanceTab } from '@/components/console/intelligence/GuidanceTab';
import { ModelPolicyTab } from '@/components/console/intelligence/ModelPolicyTab';
import { OverviewTab } from '@/components/console/intelligence/OverviewTab';
import { SettingsTab } from '@/components/console/intelligence/SettingsTab';
import { TiersTab } from '@/components/console/intelligence/TiersTab';
import { UsersTab } from '@/components/console/intelligence/UsersTab';
import { TAB_KEYS } from '@/components/console/intelligence/intelligence-copy';
import type { AgentConfigView } from '@/components/console/intelligence/intelligence-types';
import {
  TAB_IDS,
  readTabFromSearch,
  tabSearch,
  type TabId,
} from '@/components/console/intelligence/intelligence-view';
import {
  useIntelligencePage,
  type IntelligencePage,
} from '@/components/console/intelligence/use-intelligence-page';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a guest or a member sees instead of the page. */
function AccessNotice(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  return (
    <Card className="px-6 py-10 text-center">
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-warning/40 bg-[color:var(--warning-soft)] text-warning">
        <ShieldAlert size={18} aria-hidden="true" />
      </span>
      <h2 className="mt-3 text-lg font-semibold leading-6 text-text">{t(ADMIN_REQUIRED_TITLE_KEY)}</h2>
      <p role="alert" className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">
        {auth.isGuest ? t('intelligence.access.guest') : t(ADMIN_REQUIRED_DESCRIPTION_KEY)}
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
 * `/console/intelligence`: the administrator console of the Agent layer.
 *
 * Identity comes from `useAuth()` before any querying component exists, so a guest or a member
 * issues no request to `/api/admin/**`. The nav entry is `adminOnly`; this is the panel's own
 * guarantee, not a second guess at the role.
 */
export function IntelligencePanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') {
    return <LoadingBlock label={t('intelligence.page.checkingAccess')} />;
  }
  return auth.isAdmin ? <IntelligenceAdminPanel /> : <AccessNotice />;
}

/** The selected tab, kept in `?tab=` without a navigation (so Back is not polluted). */
function useTabState(): [TabId, (tab: TabId) => void] {
  const [tab, setTab] = useState<TabId>('overview');
  useEffect(() => {
    setTab(readTabFromSearch(window.location.search));
  }, []);
  function choose(next: TabId): void {
    setTab(next);
    window.history.replaceState(null, '', `${window.location.pathname}${tabSearch(next)}`);
  }
  return [tab, choose];
}

function TabBar({ value, onChange }: { value: TabId; onChange: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  const items = TAB_IDS.map((id) => ({ value: id, label: t(TAB_KEYS[id]) }));
  return (
    <>
      <div className="hidden sm:block">
        <Tabs variant="underline" size="md" label={t('intelligence.tabs.label')} value={value} onChange={onChange} items={items} />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('intelligence.tabs.more')}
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

interface HeaderProps {
  page: IntelligencePage;
  config: AgentConfigView;
  onToggleMaster: (next: boolean) => void;
}

function PageHeader({ page, config, onToggleMaster }: HeaderProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="label-caps">{t('intelligence.page.eyebrow')}</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{t('intelligence.page.title')}</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t('intelligence.page.description')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <BreakerBadge breaker={config.breakerState} resetting={page.isResetting} onReset={() => { void page.reset(); }} />
        <Switch
          label={t('intelligence.master.aria')}
          description={`${t('intelligence.master.label')}: ${config.enabled ? t('intelligence.master.on') : t('intelligence.master.off')}`}
          checked={config.enabled}
          pending={page.isSaving}
          onCheckedChange={onToggleMaster}
        />
        <Button
          size="sm"
          variant="secondary"
          loading={page.config.fetching}
          loadingLabel={t('common.state.loading')}
          leftIcon={<RefreshCw size={13} aria-hidden="true" />}
          onClick={page.config.refresh}
        >
          {t('intelligence.page.refresh')}
        </Button>
      </div>
    </div>
  );
}

function IntelligenceAdminPanel(): ReactNode {
  const { t } = useI18n();
  const page = useIntelligencePage();
  const [tab, setTab] = useTabState();
  const [confirmOff, setConfirmOff] = useState(false);
  const config = page.current;

  if (page.config.loading && !config) return <LoadingBlock label={t('intelligence.page.loading')} />;
  if (!config) {
    if (page.config.error && isUnauthorized(page.config.error)) return <AccessNotice />;
    return (
      <ErrorState
        title={t('intelligence.page.loadFailedTitle')}
        message={page.config.error?.message ?? ''}
        action={
          <Button size="sm" variant="secondary" onClick={page.config.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }

  async function setMaster(enabled: boolean): Promise<void> {
    await page.save({ enabled }, 'intelligence.master.saveFailed');
    setConfirmOff(false);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        page={page}
        config={config}
        onToggleMaster={(next) => {
          if (next) void setMaster(true);
          else setConfirmOff(true);
        }}
      />
      {!config.layerOn ? (
        <p role="alert" className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-sm text-warning">
          {t('intelligence.layerOffNotice')}
        </p>
      ) : null}
      <TabBar value={tab} onChange={setTab} />
      <TabBody tab={tab} page={page} config={config} onGoTab={setTab} onEnable={() => { void setMaster(true); }} />
      <ConfirmDialog
        open={confirmOff}
        destructive
        busy={page.isSaving}
        title={t('intelligence.master.offTitle')}
        description={t('intelligence.master.offDescription')}
        confirmLabel={t('intelligence.master.offConfirm')}
        onConfirm={() => {
          void setMaster(false);
        }}
        onCancel={() => {
          setConfirmOff(false);
        }}
      />
    </div>
  );
}

interface TabBodyProps {
  tab: TabId;
  page: IntelligencePage;
  config: AgentConfigView;
  onGoTab: (tab: TabId) => void;
  onEnable: () => void;
}

/** Only the chosen tab is mounted, so its queries run lazily. */
function TabBody({ tab, page, config, onGoTab, onEnable }: TabBodyProps): ReactNode {
  switch (tab) {
    case 'overview':
      return <OverviewTab config={config} onGoTab={onGoTab} onEnable={onEnable} isEnabling={page.isSaving} />;
    case 'models':
      return (
        <ModelPolicyTab
          hasFastModel={config.fast.target !== null}
          inheritedEvery={config.reflection.everyTurns}
          onGoToFastModel={() => {
            onGoTab('fastModel');
          }}
        />
      );
    case 'fastModel':
      return (
        <FastModelTab
          config={config}
          breaker={config.breakerState}
          onSave={page.save}
          onResetBreaker={() => {
            void page.reset();
          }}
          isResetting={page.isResetting}
        />
      );
    case 'tiers':
      return <TiersTab config={config} onSave={page.save} />;
    case 'guidance':
      return <GuidanceTab config={config} onSave={page.save} />;
    case 'capability':
      return (
        <CapabilityTab
          config={config}
          onSave={page.save}
          onGoToFastModel={() => {
            onGoTab('fastModel');
          }}
          onGoTab={onGoTab}
        />
      );
    case 'users':
      return <UsersTab />;
    case 'activity':
      return <ActivityTab />;
    case 'advanced':
      return <SettingsTab config={config} onSave={page.save} />;
  }
}
