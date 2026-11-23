'use client';

import type { ReactNode } from 'react';
import {
  MIN_INTAKE_SAMPLE,
  type IntakeStats,
} from '@/components/console/intelligence/capability/capability-types';
import { hasIntakeSample } from '@/components/console/intelligence/capability/capability-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

type CountKey = Exclude<keyof IntakeStats, 'p50WaitMs' | 'p95WaitMs'>;

const COUNT_LABELS: readonly { key: CountKey; label: MessageKey }[] = [
  { key: 'asked', label: 'intelligence.capability.intakeAsked' },
  { key: 'hit', label: 'intelligence.capability.intakeHit' },
  { key: 'none', label: 'intelligence.capability.intakeNone' },
  { key: 'timeout', label: 'intelligence.capability.intakeTimeout' },
  { key: 'late', label: 'intelligence.capability.intakeLate' },
  { key: 'unparsed', label: 'intelligence.capability.intakeUnparsed' },
  { key: 'noteRejected', label: 'intelligence.capability.intakeNoteDropped' },
];

/** The wait percentiles, or "not enough data" while the window holds too few triages. */
function WaitLine({ stats }: { stats: IntakeStats }): ReactNode {
  const { t } = useI18n();
  const isEnough = hasIntakeSample(stats);
  return (
    <p
      className="tabular text-xs text-muted"
      data-intake-wait={isEnough ? 'sample' : 'insufficient'}
    >
      <span className="text-text">{t('intelligence.capability.intakeWaitTitle')}: </span>
      {isEnough
        ? t('intelligence.capability.intakeWaitLine', {
            p50: stats.p50WaitMs ?? 0,
            p95: stats.p95WaitMs ?? 0,
          })
        : `${t('intelligence.capability.notEnoughData')} (${stats.asked}/${MIN_INTAKE_SAMPLE})`}
    </p>
  );
}

/** How many tasks were triaged in the window and how each ended. */
export function CapabilityIntakeMetrics({ stats }: { stats: IntakeStats }): ReactNode {
  const { t } = useI18n();
  return (
    <section
      aria-label={t('intelligence.capability.intakeMetricsTitle')}
      className="space-y-2"
      data-intake-metrics="true"
    >
      <h3 className="text-xs font-medium text-text">
        {t('intelligence.capability.intakeMetricsTitle')}
      </h3>
      <p className="text-xs leading-5 text-muted">
        {t('intelligence.capability.intakeMetricsHint')}
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {COUNT_LABELS.map(({ key, label }) => (
          <div
            key={key}
            data-intake-count={key}
            className="rounded-md border border-border px-3 py-2"
          >
            <dt className="text-[11px] text-muted">{t(label)}</dt>
            <dd className="tabular text-sm font-semibold text-text">{stats[key]}</dd>
          </div>
        ))}
      </dl>
      <WaitLine stats={stats} />
    </section>
  );
}
