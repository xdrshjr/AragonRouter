'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import { getAgentOverview } from '@/components/console/api';
import { ActivityTab } from '@/components/console/agent/ActivityTab';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import { AGENT_TAB_IDS, type AgentOverview, type AgentTab } from '@/components/console/agent/agent-types';
import { resolveStatusBanner } from '@/components/console/agent/agent-view';
import { GenesTab } from '@/components/console/agent/GenesTab';
import { InboxTab } from '@/components/console/agent/InboxTab';
import { MemoriesTab } from '@/components/console/agent/MemoriesTab';
import { OnboardingCard } from '@/components/console/agent/OnboardingCard';
import { OverviewTab } from '@/components/console/agent/OverviewTab';
import { PreviewTab } from '@/components/console/agent/PreviewTab';
import { SettingsTab } from '@/components/console/agent/SettingsTab';
import { StatusCard } from '@/components/console/agent/StatusCard';
import {
  useAgentPrefs,
  useAgentQuery,
  type PrefsController,
} from '@/components/console/agent/use-agent-query';
import type { AdminQueryState } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const TAB_KEYS: Readonly<Record<AgentTab, MessageKey>> = {
  overview: 'agent.tabs.overview',
  genes: 'agent.tabs.genes',
  memories: 'agent.tabs.memories',
  inbox: 'agent.tabs.inbox',
  activity: 'agent.tabs.activity',
  preview: 'agent.tabs.preview',
  settings: 'agent.tabs.settings',
};

function readTabFromUrl(): AgentTab | null {
  if (typeof window === 'undefined') return null;
  const value = new URLSearchParams(window.location.search).get('tab');
  return (AGENT_TAB_IDS as readonly string[]).includes(value ?? '') ? (value as AgentTab) : null;
}

/** The open tab, kept in `?tab=` so a reload or a shared link lands on the same section. */
function useAgentTab(): [AgentTab, (tab: AgentTab) => void] {
  const [tab, setTab] = useState<AgentTab>('overview');
  useEffect(() => {
    const fromUrl = readTabFromUrl();
    if (fromUrl) setTab(fromUrl);
  }, []);
  const change = useCallback((next: AgentTab) => {
    setTab(next);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }, []);
  return [tab, change];
}

interface TabBarProps {
  tab: AgentTab;
  inbox: number;
  onChange: (tab: AgentTab) => void;
}

/** Tabs from 640 px up, a select below it. The inbox tab carries the pending count. */
function AgentTabBar({ tab, inbox, onChange }: TabBarProps): ReactNode {
  const { t } = useI18n();
  const items = AGENT_TAB_IDS.map((value) => ({
    value,
    label: t(TAB_KEYS[value]),
    badge:
      value === 'inbox' && inbox > 0 ? (
        <Badge tone="brand" size="sm" data-inbox-count={inbox}>
          {inbox}
        </Badge>
      ) : undefined,
  }));
  return (
    <>
      <div className="hidden sm:block">
        <Tabs variant="underline" size="md" items={items} value={tab} onChange={onChange} label={t('agent.tabs.label')} />
      </div>
      <div className="sm:hidden">
        <Select
          aria-label={t('agent.tabs.choose')}
          value={tab}
          options={items.map(({ value, label }) => ({ value, label }))}
          onChange={(event) => onChange(event.target.value as AgentTab)}
        />
      </div>
    </>
  );
}

interface ContentProps {
  tab: AgentTab;
  controller: PrefsController;
  overview: AdminQueryState<AgentOverview>;
  onTab: (tab: AgentTab) => void;
}

function TabContent({ tab, controller, overview, onTab }: ContentProps): ReactNode {
  const prefs = controller.prefs;
  if (prefs === null) return null;
  const models = overview.data?.enabledModels ?? [];
  const refreshAll = overview.refresh;
  if (tab === 'overview') return <OverviewTab overview={overview} onOpenTab={onTab} />;
  if (tab === 'genes') return <GenesTab onChanged={refreshAll} onOpenInbox={() => onTab('inbox')} />;
  if (tab === 'memories') return <MemoriesTab onChanged={refreshAll} />;
  if (tab === 'inbox') return <InboxTab onChanged={refreshAll} />;
  if (tab === 'activity') return <ActivityTab />;
  if (tab === 'preview') return <PreviewTab models={models} reflectionMode={overview.data?.reflectionMode ?? 'after'} />;
  return <SettingsTab controller={controller} onErased={refreshAll} />;
}

/**
 * `/console/agent` body: header with the personal on/off switch, the one status banner, the
 * welcome card on first visit, the seven tabs and their content. Preferences and the overview
 * counters live here because three places read them (header, banner, inbox badge).
 */
export function AgentPanel(): ReactNode {
  const { t } = useI18n();
  const controller = useAgentPrefs();
  const overview = useAgentQuery((signal) => getAgentOverview(signal), []);
  const [tab, setTab] = useAgentTab();
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const prefs = controller.prefs;
  const banner = prefs ? resolveStatusBanner(prefs, overview.data) : null;
  const showWelcome = prefs !== null && !prefs.onboarded && !welcomeDismissed && tab === 'overview';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label-caps">{t('agent.page.eyebrow')}</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{t('agent.page.title')}</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t('agent.page.description')}</p>
        </div>
        {prefs ? (
          <Switch
            label={t('agent.page.enableLabel')}
            checked={prefs.enabled}
            pending={controller.pending.has('enabled')}
            onCheckedChange={(enabled) => {
              void controller.update({ enabled });
            }}
          />
        ) : null}
      </div>
      {controller.loading ? (
        <div role="status">
          <LoadingBlock label={t('agent.page.loading')} />
        </div>
      ) : null}
      {!controller.loading && controller.error && !prefs ? (
        <ErrorState
          title={t('agent.page.loadFailedTitle')}
          message={describeAgentFailure(t, controller.error)}
          action={
            <Button size="sm" variant="secondary" onClick={controller.reload}>
              {t('agent.page.retry')}
            </Button>
          }
        />
      ) : null}
      {prefs ? (
        <>
          {banner ? <StatusCard kind={banner} prefs={prefs} /> : null}
          {showWelcome ? (
            <OnboardingCard
              prefs={prefs}
              busy={controller.pending.has('geneLearning')}
              onConfirm={controller.update}
              onDismiss={() => setWelcomeDismissed(true)}
            />
          ) : null}
          <AgentTabBar tab={tab} inbox={overview.data?.inbox ?? 0} onChange={setTab} />
          <div role="tabpanel" data-tab={tab}>
            <TabContent tab={tab} controller={controller} overview={overview} onTab={setTab} />
          </div>
        </>
      ) : null}
    </div>
  );
}
