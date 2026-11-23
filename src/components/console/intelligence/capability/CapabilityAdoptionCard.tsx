'use client';

import type { ReactNode } from 'react';
import {
  CapabilityIntakeMetrics,
} from '@/components/console/intelligence/capability/CapabilityIntakeMetrics';
import {
  Bar,
  CounterGrid,
  DistributionList,
  UnclassifiedTools,
} from '@/components/console/intelligence/capability/CapabilityAdoptionParts';
import {
  EXECUTOR_HINT_KEYS,
  EXECUTOR_KEYS,
  SOURCE_KEYS,
} from '@/components/console/intelligence/capability/capability-copy';
import type {
  CapabilitySnapshot,
  CapabilityWindow,
  CoverageRow,
  ExecutorClass,
  CapabilitySource,
} from '@/components/console/intelligence/capability/capability-types';
import {
  adoptionRate,
  isWindowEmpty,
  widestHints,
} from '@/components/console/intelligence/capability/capability-view';
import { CAPABILITY_NAME_KEYS } from '@/components/console/media/media-copy';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Tabs } from '@/components/ui/Tabs';
import { useI18n } from '@/i18n/LocaleProvider';

function AdoptionRate({ row }: { row: CoverageRow }): ReactNode {
  const { t } = useI18n();
  const rate = adoptionRate(row.hints, row.followed);
  return (
    <span className="tabular text-xs text-muted" data-adoption-rate={rate ?? 'none'}>
      {rate === null
        ? t('intelligence.capability.notEnoughData')
        : t('intelligence.capability.adoptionRate', { percent: rate })}
    </span>
  );
}

function AdoptionRow({ row, widest }: { row: CoverageRow; widest: number }): ReactNode {
  const { t } = useI18n();
  const name = t(CAPABILITY_NAME_KEYS[row.id]);
  return (
    <li data-adoption-row={row.id} className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-sm text-text">{name}</span>
        <AdoptionRate row={row} />
      </div>
      <Bar
        value={row.hints}
        max={widest}
        label={t('intelligence.capability.barHints', { name })}
        valueText={String(row.hints)}
        tone="muted"
      />
      <Bar
        value={row.followed}
        max={widest}
        label={t('intelligence.capability.barFollowed', { name })}
        valueText={String(row.followed)}
        tone="brand"
      />
      <p className="tabular text-[11px] text-muted">
        {t('intelligence.capability.rowCounts', { hints: row.hints, followed: row.followed })}
      </p>
    </li>
  );
}

function WindowSwitch(props: {
  days: CapabilityWindow;
  onDays: (days: CapabilityWindow) => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Tabs
      size="sm"
      className="[&_[role=tab]]:h-10"
      label={t('intelligence.capability.windowLabel')}
      value={String(props.days)}
      onChange={(value) => {
        props.onDays(value === '30' ? 30 : 7);
      }}
      items={[
        { value: '7', label: t('intelligence.capability.window7') },
        { value: '30', label: t('intelligence.capability.window30') },
      ]}
    />
  );
}

export interface CapabilityAdoptionCardProps {
  snapshot: CapabilitySnapshot;
  days: CapabilityWindow;
  onDays: (days: CapabilityWindow) => void;
}

/**
 * Whether the hints did anything: per capability, hints offered against calls that followed
 * within the window, plus where the hints came from, what the clients can run and what went
 * wrong. A percentage is shown only when the sample is large enough to mean something.
 */
export function CapabilityAdoptionCard(props: CapabilityAdoptionCardProps): ReactNode {
  const { snapshot, days, onDays } = props;
  const { t } = useI18n();
  const isEmpty = isWindowEmpty(snapshot.coverage);
  const widest = widestHints(snapshot.coverage);
  return (
    <Card>
      <CardHeader
        divided
        actions={<WindowSwitch days={days} onDays={onDays} />}
      >
        <CardTitle description={t('intelligence.capability.adoptionDescription')}>
          {t('intelligence.capability.adoptionTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {isEmpty ? (
          <EmptyState
            compact
            title={t('intelligence.capability.adoptionEmptyTitle')}
            description={t('intelligence.capability.adoptionEmptyBody', { days: snapshot.days })}
          />
        ) : (
          <ul className="space-y-4" aria-label={t('intelligence.capability.adoptionTitle')}>
            {snapshot.coverage.map((row) => (
              <AdoptionRow key={row.id} row={row} widest={widest} />
            ))}
          </ul>
        )}
        <div className="grid gap-6 md:grid-cols-2">
          <DistributionList
            title={t('intelligence.capability.sourcesDistribution')}
            counts={snapshot.bySource}
            labelOf={(id) => t(SOURCE_KEYS[id as CapabilitySource])}
          />
          <DistributionList
            title={t('intelligence.capability.executorsDistribution')}
            counts={snapshot.executors.counts}
            labelOf={(id) => t(EXECUTOR_KEYS[id as ExecutorClass])}
            hintOf={(id) => t(EXECUTOR_HINT_KEYS[id as ExecutorClass])}
          />
        </div>
        <CapabilityIntakeMetrics stats={snapshot.intake} />
        <UnclassifiedTools tools={snapshot.executors.unclassified} />
        <CounterGrid counters={snapshot.counters} />
      </CardContent>
    </Card>
  );
}
