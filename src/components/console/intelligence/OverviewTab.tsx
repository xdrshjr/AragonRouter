'use client';

import { Check, Circle } from 'lucide-react';
import type { ReactNode } from 'react';
import { getAgentStats } from '@/components/console/api';
import {
  FEATURE_KEYS,
  SKIP_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  AGENT_FEATURES,
  MIN_RATED_ADVICE,
  type AdviceTally,
  type AgentConfigView,
  type AgentStats,
} from '@/components/console/intelligence/intelligence-types';
import {
  checklistItems,
  helpfulPercent,
  seriesValues,
  showChecklist,
  skipBars,
  sparkPoints,
  type ChecklistStep,
  type TabId,
} from '@/components/console/intelligence/intelligence-view';
import { CompatCard } from '@/components/console/intelligence/CompatCard';
import { PreflightChip } from '@/components/console/intelligence/PreflightChip';
import { EffectCard } from '@/components/console/intelligence/EffectCard';
import { formatCompactNumber, formatNumber } from '@/components/console/format';
import { StatCard } from '@/components/console/StatCard';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { Progress } from '@/components/ui/Progress';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface OverviewTabProps {
  config: AgentConfigView;
  onGoTab: (tab: TabId) => void;
  onEnable: () => void;
  isEnabling: boolean;
}

const STEP_KEYS: Readonly<Record<ChecklistStep, MessageKey>> = {
  fast: 'intelligence.checklist.fast',
  models: 'intelligence.checklist.models',
  master: 'intelligence.checklist.master',
};

const DAYS = 7;
const DASH = '—';

/** Stat cards with sparklines, the models that carry augmentation, and why requests were skipped. */
export function OverviewTab(props: OverviewTabProps): ReactNode {
  const { t } = useI18n();
  const query = useAdminQuery((signal) => getAgentStats(DAYS, signal), []);
  const stats = query.data;
  const items = checklistItems(props.config, stats);
  if (query.loading) return <LoadingBlock label={t('common.state.loading')} />;
  return (
    <div className="space-y-4">
      {showChecklist(items) ? (
        <Checklist items={items} onGoTab={props.onGoTab} onEnable={props.onEnable} isEnabling={props.isEnabling} />
      ) : null}
      {query.error && !stats ? (
        <ErrorState
          title={t('intelligence.overview.statsFailed')}
          message={query.error.message}
          action={
            <Button size="sm" variant="secondary" onClick={query.refresh}>
              {t('intelligence.page.retry')}
            </Button>
          }
        />
      ) : (
        <>
          <StatRow stats={stats} />
          <PreflightChip stats={stats} isActive={props.config.reflection.mode === 'preflight'} />
          <EffectCard
            holdoutPercent={props.config.reflection.holdoutPercent}
            models={(stats?.enabledModels ?? []).filter((m) => m.reflection).map((m) => m.modelId)}
            onGoTab={props.onGoTab}
          />
          <div className="grid gap-4 lg:grid-cols-2">
            <EnabledModelsCard stats={stats} onGoTab={props.onGoTab} />
            <SkipCard stats={stats} />
          </div>
          <CompatCard stats={stats} onGoTab={props.onGoTab} />
        </>
      )}
    </div>
  );
}

function Checklist({
  items,
  onGoTab,
  onEnable,
  isEnabling,
}: {
  items: ReturnType<typeof checklistItems>;
  onGoTab: (tab: TabId) => void;
  onEnable: () => void;
  isEnabling: boolean;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.checklist.subtitle')}>
          {t('intelligence.checklist.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-2">
          {items.map((item, index) => (
            <li key={item.step} className="flex flex-wrap items-center gap-3">
              <span
                aria-hidden="true"
                className={
                  item.done
                    ? 'flex h-5 w-5 items-center justify-center rounded-full bg-brand text-white'
                    : 'flex h-5 w-5 items-center justify-center rounded-full border border-border-strong text-muted'
                }
              >
                {item.done ? <Check size={12} /> : <Circle size={8} />}
              </span>
              <span className="min-w-0 flex-1 text-sm text-text">
                {index + 1}. {t(STEP_KEYS[item.step])}
              </span>
              <Badge size="sm" tone={item.done ? 'success' : 'neutral'}>
                {item.done ? t('intelligence.checklist.done') : t('intelligence.checklist.todo')}
              </Badge>
              {!item.done ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={item.step === 'master' && isEnabling}
                  loadingLabel={t('common.state.working')}
                  onClick={() => {
                    if (item.tab) onGoTab(item.tab);
                    else onEnable();
                  }}
                >
                  {item.tab ? t('intelligence.checklist.go') : t('intelligence.master.on')}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function Sparkline({ values, label }: { values: number[] | null; label: string }): ReactNode {
  const { t } = useI18n();
  if (!values) return null;
  const name = t('intelligence.overview.sparkLabel', { label, days: DAYS });
  return (
    <svg
      role="img"
      aria-label={name}
      viewBox="0 0 120 28"
      className="h-7 w-full text-brand"
      preserveAspectRatio="none"
    >
      <title>{name}</title>
      <polyline
        points={sparkPoints(values, 120, 28)}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function StatRow({ stats }: { stats: AgentStats | null }): ReactNode {
  const { t } = useI18n();
  const noData = stats === null || stats.series.length === 0;
  const total = (value: number): string => (noData ? DASH : formatNumber(value));
  const labels = {
    injected: t('intelligence.overview.injected'),
    reviews: t('intelligence.overview.reviews'),
    learned: t('intelligence.overview.learned'),
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard
        label={labels.injected}
        value={total(stats?.totals.injected ?? 0)}
        hint={
          <>
            <span className="block">{t('intelligence.overview.injectedHint')}</span>
            <Sparkline values={seriesValues(stats, (p) => p.injected)} label={labels.injected} />
          </>
        }
      />
      <StatCard
        label={labels.reviews}
        value={total(stats?.totals.reviews ?? 0)}
        hint={
          <>
            <span className="block">
              {noData ? t('intelligence.common.dash') : t('intelligence.overview.reviewsHint', { advice: formatNumber(stats?.totals.advice ?? 0) })}
            </span>
            {stats ? <HelpfulRate advice={stats.advice} /> : null}
            <Sparkline values={seriesValues(stats, (p) => p.reviews)} label={labels.reviews} />
          </>
        }
      />
      <StatCard
        label={labels.learned}
        value={total(stats?.totals.learned ?? 0)}
        hint={
          <>
            <span className="block">{t('intelligence.overview.learnedHint')}</span>
            <Sparkline values={seriesValues(stats, (p) => p.learnProposals)} label={labels.learned} />
          </>
        }
      />
      <StatCard
        label={t('intelligence.overview.tokens')}
        value={
          noData
            ? DASH
            : t('intelligence.overview.tokensValue', {
                input: formatCompactNumber(stats?.tokens.input ?? 0),
                output: formatCompactNumber(stats?.tokens.output ?? 0),
              })
        }
        tone={stats && stats.totals.failures > 0 ? 'warning' : 'neutral'}
        hint={
          stats && stats.totals.failures > 0
            ? t('intelligence.overview.failures', { count: stats.totals.failures })
            : t('intelligence.overview.tokensHint')
        }
      />
    </div>
  );
}

/** Share of rated advice that members called helpful; a handful of ratings says nothing. */
function HelpfulRate({ advice }: { advice: AdviceTally }): ReactNode {
  const { t } = useI18n();
  const rated = advice.helpful + advice.noise;
  const percent = helpfulPercent(advice);
  const text =
    percent === null
      ? t('intelligence.overview.helpfulRateFew', { count: rated, min: MIN_RATED_ADVICE })
      : t('intelligence.overview.helpfulRateValue', { percent, count: formatNumber(rated) });
  return (
    <span className="block">
      {t('intelligence.overview.helpfulRate')}: {text}
    </span>
  );
}

function EnabledModelsCard({ stats, onGoTab }: { stats: AgentStats | null; onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  const models = stats?.enabledModels ?? [];
  return (
    <Card>
      <CardHeader divided>
        <CardTitle>{t('intelligence.overview.enabledModels')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {models.length === 0 ? (
          <p className="text-sm text-muted">{t('intelligence.overview.noEnabled')}</p>
        ) : (
          <ul className="space-y-2">
            {models.map((model) => (
              <li key={model.modelId} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 max-w-full truncate font-mono text-sm text-text">{model.modelId}</span>
                {AGENT_FEATURES.filter((feature) => model[feature]).map((feature) => (
                  <Badge key={feature} size="sm" tone="brand">
                    {t(FEATURE_KEYS[feature])}
                  </Badge>
                ))}
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-1">
          <p className="text-xs font-medium text-text">{t('intelligence.overview.topModels')}</p>
          {(stats?.byModel.length ?? 0) === 0 ? (
            <p className="text-xs text-muted">{t('intelligence.overview.topModelsEmpty')}</p>
          ) : (
            <ul className="space-y-0.5">
              {stats?.byModel.map((item) => (
                <li key={item.modelId} className="flex justify-between gap-2 text-xs">
                  <span className="truncate font-mono text-muted">{item.modelId}</span>
                  <span className="tabular text-text">{formatNumber(item.count)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onGoTab('models');
          }}
        >
          {t('intelligence.overview.manageModels')}
        </Button>
      </CardContent>
    </Card>
  );
}

function SkipCard({ stats }: { stats: AgentStats | null }): ReactNode {
  const { t } = useI18n();
  const bars = skipBars(stats?.bySkip ?? []);
  return (
    <Card>
      <CardHeader divided>
        <CardTitle>{t('intelligence.overview.skipTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {bars.length === 0 ? (
          <p className="text-sm text-muted">{t('intelligence.overview.skipEmpty')}</p>
        ) : (
          bars.map((bar) => (
            <div key={bar.reason} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate text-text">{t(SKIP_KEYS[bar.reason])}</span>
                <span className="tabular text-muted">{bar.percent}%</span>
              </div>
              <Progress
                value={bar.percent}
                max={100}
                label={t(SKIP_KEYS[bar.reason])}
                valueText={`${bar.percent}%`}
              />
            </div>
          ))
        )}
        <p className="text-[11px] leading-4 text-muted">{t('intelligence.overview.skipFootnote')}</p>
        {stats && stats.droppedBookkeeping > 0 ? (
          <p className="text-[11px] leading-4 text-warning">
            {t('intelligence.overview.droppedBookkeeping', { count: stats.droppedBookkeeping })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
