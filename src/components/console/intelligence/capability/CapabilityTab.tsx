'use client';

import { useState, type ReactNode } from 'react';
import { fetchCapabilitySnapshot } from '@/components/console/api';
import {
  CapabilityAdoptionCard,
} from '@/components/console/intelligence/capability/CapabilityAdoptionCard';
import {
  CapabilityCoverageCard,
} from '@/components/console/intelligence/capability/CapabilityCoverageCard';
import { CapabilityChain } from '@/components/console/intelligence/capability/CapabilityChain';
import { CapabilityDryRun } from '@/components/console/intelligence/capability/CapabilityDryRun';
import {
  CapabilitySettingsCard,
} from '@/components/console/intelligence/capability/CapabilitySettingsCard';
import type {
  CapabilitySnapshot,
  CapabilityWindow,
} from '@/components/console/intelligence/capability/capability-types';
import type {
  AgentConfigView,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import { describeFailure } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';

/** What the read model is doing; the settings card does not wait for it. */
export interface SnapshotState {
  snapshot: CapabilitySnapshot | null;
  /** A later load (another window, a retry) is running; the shown data is the previous one. */
  isRefreshing: boolean;
  /** The server's or the network's wording, `null` when the last load worked. */
  error: string | null;
}

export interface CapabilityTabViewProps {
  config: AgentConfigView;
  state: SnapshotState;
  days: CapabilityWindow;
  onDays: (days: CapabilityWindow) => void;
  onRetry: () => void;
  onSave: SaveConfig;
  onGoToFastModel: () => void;
  onGoTab: (tab: TabId) => void;
}

function Gate({ state, onRetry, children }: {
  state: SnapshotState;
  onRetry: () => void;
  children: (snapshot: CapabilitySnapshot) => ReactNode;
}): ReactNode {
  const { t } = useI18n();
  if (state.snapshot) {
    return <div aria-busy={state.isRefreshing || undefined}>{children(state.snapshot)}</div>;
  }
  if (state.error !== null) {
    return (
      <Card>
        <ErrorState
          compact
          title={t('intelligence.capability.loadFailed')}
          message={state.error}
          action={
            <Button size="sm" variant="secondary" className="min-h-10" onClick={onRetry}>
              {t('intelligence.page.retry')}
            </Button>
          }
        />
      </Card>
    );
  }
  return (
    <Card>
      <LoadingBlock label={t('common.state.loading')} />
    </Card>
  );
}

/**
 * The tab without its data fetching: four cards in the order the spec gives them. Only the
 * coverage and adoption cards wait for the read model, so the switches are usable at once.
 */
export function CapabilityTabView(props: CapabilityTabViewProps): ReactNode {
  const { config, state, days, onDays, onRetry, onSave, onGoToFastModel, onGoTab } = props;
  const { t } = useI18n();
  return (
    <div className="space-y-4 [&_input:not([type=checkbox])]:h-10 [&_select]:h-10">
      <h2 className="sr-only">{t('intelligence.capability.title')}</h2>
      <p className="text-xs leading-5 text-muted">{t('intelligence.capability.description')}</p>
      <CapabilitySettingsCard
        settings={config.capability}
        snapshot={state.snapshot}
        onSave={onSave}
        onSaved={onRetry}
        onGoToFastModel={onGoToFastModel}
        hasFastModel={config.fast.target !== null}
        fastTimeoutMs={config.fast.timeoutMs}
      />
      <Gate state={state} onRetry={onRetry}>
        {(snapshot) => <CapabilityCoverageCard snapshot={snapshot} />}
      </Gate>
      <CapabilityChain onGoTab={onGoTab} />
      <CapabilityDryRun budgetUnits={config.capability.budgetUnits} />
      <Gate state={state} onRetry={onRetry}>
        {(snapshot) => (
          <CapabilityAdoptionCard snapshot={snapshot} days={days} onDays={onDays} />
        )}
      </Gate>
    </div>
  );
}

export interface CapabilityTabProps {
  config: AgentConfigView;
  onSave: SaveConfig;
  onGoToFastModel: () => void;
  onGoTab: (tab: TabId) => void;
}

/** The "Capability awareness" tab of `/console/intelligence`. */
export function CapabilityTab(props: CapabilityTabProps): ReactNode {
  const { config, onSave, onGoToFastModel, onGoTab } = props;
  const { t } = useI18n();
  const [days, setDays] = useState<CapabilityWindow>(7);
  const query = useAdminQuery((signal) => fetchCapabilitySnapshot(days, signal), [days]);
  return (
    <CapabilityTabView
      config={config}
      state={{
        snapshot: query.data,
        isRefreshing: query.fetching,
        error: query.error ? describeFailure(t, query.error) : null,
      }}
      days={days}
      onDays={setDays}
      onRetry={query.refresh}
      onSave={onSave}
      onGoToFastModel={onGoToFastModel}
      onGoTab={onGoTab}
    />
  );
}
