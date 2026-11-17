'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import type { ProviderDto } from '@/components/console/capability-types';
import { probeTone } from '@/components/console/capabilities/capability-state';
import {
  KEY_STRATEGY_KEYS,
  describeProbeSummary,
  formatRelativeEpoch,
  isKeyOnlyProbe,
} from '@/components/console/capabilities/capability-copy';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ProviderBadgesProps {
  provider: ProviderDto;
  now: number;
}

/**
 * The three proofs an upstream carries: its last free probe, whether a real sample ever went
 * through it (the only proof that an ARK model is activated), and how it leaves the building.
 * An `ok` probe of a key-only preset says so right there, so nobody mistakes "the key is
 * valid" for "the model works".
 */
export function ProviderBadges({ provider, now }: ProviderBadgesProps): ReactNode {
  const { t } = useI18n();
  const { lastTest, lastLive, egress } = provider;
  const liveKey = lastLive?.ok ? 'capability.provider.liveOk' : 'capability.provider.liveFailed';
  const needsLiveProof =
    lastTest?.outcome === 'ok' && isKeyOnlyProbe(provider.preset) && lastLive?.ok !== true;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {lastTest === null ? (
          <Badge tone="neutral">{t('capability.provider.notProbed')}</Badge>
        ) : (
          <StatusBadge
            tone={probeTone(lastTest.outcome)}
            label={describeProbeSummary(t, lastTest, now)}
            srPrefix={t('capability.provider.srProbe')}
          />
        )}
        {lastLive === null ? (
          <Badge tone="neutral">{t('capability.provider.notLive')}</Badge>
        ) : (
          <StatusBadge
            tone={lastLive.ok ? 'success' : 'danger'}
            label={t(liveKey, { time: formatRelativeEpoch(t, lastLive.at, now) })}
            srPrefix={t('capability.provider.srLive')}
          />
        )}
        <Badge tone="neutral">
          {egress.mode === 'direct'
            ? t('capability.egress.direct')
            : t('capability.egress.airports', {
                count: egress.airportCount,
                strategy: t(KEY_STRATEGY_KEYS[egress.strategy]),
              })}
        </Badge>
      </div>
      {needsLiveProof ? (
        <p className="text-[11px] leading-4 text-muted">{t('capability.probe.keyOnlyNote')}</p>
      ) : null}
    </div>
  );
}
