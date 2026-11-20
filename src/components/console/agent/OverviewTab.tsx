'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { AboutCard } from '@/components/console/agent/AboutCard';
import { OrgGuidanceCard } from '@/components/console/agent/OrgGuidanceCard';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { AgentOverview, AgentTab } from '@/components/console/agent/agent-types';
import { formatNumber } from '@/components/console/format';
import type { AdminQueryState } from '@/components/console/use-admin-query';
import { StatCard } from '@/components/console/StatCard';
import { useI18n } from '@/i18n/LocaleProvider';

export interface OverviewTabProps {
  overview: AdminQueryState<AgentOverview>;
  onOpenTab: (tab: AgentTab) => void;
}

function StatRow({ data, onOpenTab }: { data: AgentOverview; onOpenTab: (tab: AgentTab) => void }): ReactNode {
  const { t } = useI18n();
  const { genes, memories } = data.counts;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard
        label={t('agent.overview.genes')}
        value={formatNumber(genes.published)}
        hint={
          genes.candidate > 0 ? (
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() => onOpenTab('inbox')}
            >
              {t('agent.overview.pendingHint', { count: genes.candidate })}
            </button>
          ) : undefined
        }
      />
      <StatCard
        label={t('agent.overview.memories')}
        value={formatNumber(memories.active)}
        hint={
          memories.pending > 0 ? (
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() => onOpenTab('inbox')}
            >
              {t('agent.overview.pendingHint', { count: memories.pending })}
            </button>
          ) : undefined
        }
      />
      <StatCard
        label={t('agent.overview.injected')}
        value={formatNumber(data.week.injected)}
        hint={t('agent.overview.injectedHint', { count: data.week.reviews })}
      />
      <StatCard
        label={t('agent.overview.advice')}
        value={formatNumber(data.week.advice)}
        tone="brand"
        hint={t('agent.overview.adviceHint', { count: data.week.learned })}
      />
    </div>
  );
}

/** Counters, the five latest activity rows and the models enabled for the member. */
export function OverviewTab({ overview, onOpenTab }: OverviewTabProps): ReactNode {
  const { t } = useI18n();
  if (overview.loading) {
    return (
      <div role="status">
        <LoadingBlock label={t('agent.page.loading')} />
      </div>
    );
  }
  if (overview.error || !overview.data) {
    return (
      <ErrorState
        title={t('agent.page.loadFailedTitle')}
        message={describeAgentFailure(t, overview.error)}
        action={
          <Button size="sm" variant="secondary" onClick={overview.refresh}>
            {t('agent.page.retry')}
          </Button>
        }
      />
    );
  }
  const data = overview.data;
  return (
    <div className="space-y-4">
      <StatRow data={data} onOpenTab={onOpenTab} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card flush>
          <CardHeader divided>
            <CardTitle>{t('agent.overview.recentTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            {data.lastRuns.length === 0 ? (
              <p className="py-6 text-center text-xs leading-5 text-muted">
                {t('agent.overview.recentEmpty')}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.lastRuns.map((run) => (
                  <ActivityRow key={run.id} run={run} showTime={false} />
                ))}
              </ul>
            )}
            <div className="pt-2">
              <Button variant="link" size="sm" onClick={() => onOpenTab('activity')}>
                {t('agent.overview.openActivity')}
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-text">{t('agent.overview.modelsTitle')}</h3>
          {data.enabledModels.length === 0 ? (
            <p className="text-xs text-muted">{t('agent.overview.modelsEmpty')}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {data.enabledModels.map((model) => (
                <li key={model}>
                  <Badge mono>{model}</Badge>
                </li>
              ))}
            </ul>
          )}
          {data.reflectionControlGroup ? (
            <p className="text-[11px] leading-4 text-muted">{t('agent.overview.controlGroup')}</p>
          ) : null}
        </Card>
      </div>
      <OrgGuidanceCard overview={data} />
      <AboutCard />
    </div>
  );
}
