'use client';

import { useState, type ReactNode } from 'react';
import { getAgentEffect, type EffectArm, type EffectView } from '@/components/console/api';
import { formatNumber, formatPercent } from '@/components/console/format';
import {
  EFFECT_MIN_CONVERSATIONS,
  EFFECT_MIN_RESULTS,
} from '@/components/console/intelligence/intelligence-types';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { Progress } from '@/components/ui/Progress';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface EffectCardProps {
  /** `reflection.holdoutPercent`: 0 means there is no control group and nothing to load. */
  holdoutPercent: number;
  /** Public models that have reflection on, for the model filter. */
  models: readonly string[];
  onGoTab: (tab: TabId) => void;
}

const RANGES = [7, 14, 30] as const;
const ALL_MODELS = '';
const NONE = '—';

/** Percentage points with one decimal, signless: the sentence already says higher or lower. */
export function formatPoints(fraction: number | null): string {
  return fraction === null ? NONE : (Math.abs(fraction) * 100).toFixed(1);
}

const VERDICT_KEYS: Readonly<Record<Exclude<EffectView['verdict'], 'insufficient'>, MessageKey>> = {
  better: 'intelligence.effect.better',
  worse: 'intelligence.effect.worse',
  no_difference: 'intelligence.effect.noDifference',
};

/** The control group comparison: two bars, one sentence of verdict, and the caveat. */
export function EffectCard(props: EffectCardProps): ReactNode {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.effect.subtitle')}>
          {t('intelligence.effect.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {props.holdoutPercent <= 0 ? (
          <HoldoutOff onGoTab={props.onGoTab} />
        ) : (
          <EffectBody models={props.models} onGoTab={props.onGoTab} />
        )}
      </CardContent>
    </Card>
  );
}

function HoldoutOff({ onGoTab }: { onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <>
      <p className="text-sm text-muted">{t('intelligence.effect.off')}</p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          onGoTab('fastModel');
        }}
      >
        {t('intelligence.effect.enable')}
      </Button>
    </>
  );
}

function EffectBody(props: { models: readonly string[]; onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  const [days, setDays] = useState<number>(14);
  const [model, setModel] = useState(ALL_MODELS);
  const query = useAdminQuery(
    (signal) => getAgentEffect(days, model === ALL_MODELS ? null : model, signal),
    [days, model],
  );
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          block={false}
          aria-label={t('intelligence.effect.model')}
          value={model}
          options={[
            { value: ALL_MODELS, label: t('intelligence.effect.allModels') },
            ...props.models.map((name) => ({ value: name, label: name })),
          ]}
          onChange={(event) => {
            setModel(event.target.value);
          }}
        />
        <Select
          block={false}
          aria-label={t('intelligence.effect.range')}
          value={String(days)}
          options={RANGES.map((value) => ({
            value: String(value),
            label: t('intelligence.effect.days', { days: value }),
          }))}
          onChange={(event) => {
            setDays(Number(event.target.value));
          }}
        />
      </div>
      {query.loading ? <LoadingBlock label={t('common.state.loading')} /> : null}
      {!query.loading && query.error && !query.data ? (
        <ErrorState
          title={t('intelligence.effect.failed')}
          message={query.error.message}
          action={
            <Button size="sm" variant="secondary" onClick={query.refresh}>
              {t('intelligence.page.retry')}
            </Button>
          }
        />
      ) : null}
      {query.data ? <EffectResult view={query.data} onGoTab={props.onGoTab} /> : null}
    </>
  );
}

export function EffectResult({ view, onGoTab }: { view: EffectView; onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3" aria-live="polite">
      <RateBar
        label={t('intelligence.effect.barHoldout')}
        arm={view.holdout}
        rate={view.errorRate.holdout}
        tone="warning"
      />
      <RateBar
        label={t('intelligence.effect.barTreated')}
        arm={view.treated}
        rate={view.errorRate.treated}
        tone="brand"
      />
      <Verdict view={view} onGoTab={onGoTab} />
      <p className="text-[11px] leading-4 text-muted">{t('intelligence.effect.caveat')}</p>
    </div>
  );
}

function RateBar(props: {
  label: string;
  arm: EffectArm;
  rate: number | null;
  tone: 'brand' | 'warning';
}): ReactNode {
  const { t } = useI18n();
  const shown = props.rate === null ? t('intelligence.effect.rateNone') : formatPercent(props.rate, 1);
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate text-text">{props.label}</span>
        <span className="tabular text-muted">
          {t('intelligence.effect.barDetail', { rate: shown, results: formatNumber(props.arm.toolResults) })}
        </span>
      </div>
      <Progress
        value={(props.rate ?? 0) * 100}
        max={100}
        label={props.label}
        valueText={shown}
        tone={props.tone}
      />
    </div>
  );
}

function Verdict({ view, onGoTab }: { view: EffectView; onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  if (view.verdict === 'insufficient') return <Insufficient view={view} onGoTab={onGoTab} />;
  const { diff, low, high } = view.errorRate;
  return (
    <div className="space-y-1">
      <p className="text-sm text-text">
        {t(VERDICT_KEYS[view.verdict], {
          points: formatPoints(diff),
          low: signed(low),
          high: signed(high),
        })}
      </p>
      {view.tokensPerAvoidedFailure !== null ? (
        <p className="text-xs text-muted">
          {t('intelligence.effect.cost', { tokens: formatNumber(view.tokensPerAvoidedFailure) })}
        </p>
      ) : null}
      <p className="text-xs text-muted">
        {t('intelligence.effect.repeat', {
          treated: ratio(view.repeatRate.treated),
          control: ratio(view.repeatRate.holdout),
        })}
      </p>
    </div>
  );
}

function Insufficient({ view, onGoTab }: { view: EffectView; onGoTab: (tab: TabId) => void }): ReactNode {
  const { t } = useI18n();
  const results = Math.min(view.treated.toolResults, view.holdout.toolResults);
  const conversations = Math.min(view.treated.conversations, view.holdout.conversations);
  const progress = Math.min(results / EFFECT_MIN_RESULTS, conversations / EFFECT_MIN_CONVERSATIONS);
  const summary = t('intelligence.effect.progress', {
    results: formatNumber(results),
    minResults: EFFECT_MIN_RESULTS,
    conversations: formatNumber(conversations),
    minConversations: EFFECT_MIN_CONVERSATIONS,
  });
  return (
    <div className="space-y-2">
      <p className="text-sm text-text">{t('intelligence.effect.insufficient')}</p>
      <Progress value={Math.min(100, progress * 100)} max={100} label={summary} />
      <p className="text-xs text-muted">{summary}</p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          onGoTab('fastModel');
        }}
      >
        {t('intelligence.effect.enable')}
      </Button>
    </div>
  );
}

function signed(fraction: number | null): string {
  if (fraction === null) return NONE;
  const points = (fraction * 100).toFixed(1);
  return fraction > 0 ? `+${points}` : points;
}

function ratio(value: number | null): string {
  return value === null ? NONE : value.toFixed(2);
}
