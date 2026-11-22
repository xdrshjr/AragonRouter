'use client';

import {
  CheckCircle2,
  CircleDashed,
  Minus,
  PauseCircle,
  TriangleAlert,
  XCircle,
  Check,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { StatusBadge } from '@/components/console/capabilities/StatusBadge';
import { READINESS_LABEL_KEYS } from '@/components/console/capabilities/capability-copy';
import { CapabilityNotice } from '@/components/console/intelligence/capability/CapabilityNotice';
import {
  WARNING_KEYS,
  readinessTone,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  USER_TIERS,
  type CapabilitySnapshot,
  type CoverageRow,
  type ReadinessState,
} from '@/components/console/intelligence/capability/capability-types';
import { isServing } from '@/components/console/intelligence/capability/capability-view';
import { CAPABILITY_NAME_KEYS } from '@/components/console/media/media-copy';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const GLYPHS: Readonly<Record<ReadinessState, ReactNode>> = {
  off: <PauseCircle size={12} aria-hidden="true" />,
  no_provider: <CircleDashed size={12} aria-hidden="true" />,
  no_credential: <CircleDashed size={12} aria-hidden="true" />,
  down: <XCircle size={12} aria-hidden="true" />,
  degraded: <TriangleAlert size={12} aria-hidden="true" />,
  ready: <CheckCircle2 size={12} aria-hidden="true" />,
};

const TIER_LABEL_KEYS = {
  basic: 'capability.tier.basic',
  standard: 'capability.tier.standard',
  premium: 'capability.tier.premium',
} as const satisfies Record<string, MessageKey>;

/** Wide screens: name | readiness | tiers | offered | followed | unmet. */
const GRID =
  'sm:grid-cols-[minmax(9rem,1.2fr)_minmax(8rem,1fr)_minmax(12rem,1.6fr)_repeat(3,4.5rem)]';
const LINE_BOX =
  'rounded-md border border-border p-3 sm:rounded-none sm:border-0 sm:border-b sm:px-3';

function TierChips({ row }: { row: CoverageRow }): ReactNode {
  const { t } = useI18n();
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t('intelligence.capability.colTiers')}>
      {USER_TIERS.map((tier) => {
        const isGranted = row.tierGrants[tier];
        return (
          <li key={tier}>
            <Badge tone={isGranted ? 'success' : 'neutral'}>
              {isGranted ? (
                <Check size={11} aria-hidden="true" />
              ) : (
                <Minus size={11} aria-hidden="true" />
              )}
              {t(TIER_LABEL_KEYS[tier])}
              <span className="sr-only">
                {isGranted ? t('capability.tier.allowed') : t('capability.tier.denied')}
              </span>
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div role="cell" className="flex items-baseline justify-between gap-2 sm:block sm:text-right">
      <span className="text-[11px] text-muted sm:hidden">{label}</span>
      <span className="tabular text-sm text-text">{children}</span>
    </div>
  );
}

function ConfigureLink(): ReactNode {
  const { t } = useI18n();
  return (
    <Link
      href="/console/capabilities"
      className={
        'inline-flex min-h-10 items-center text-xs text-brand underline-offset-2 hover:underline ' +
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand'
      }
    >
      {t('intelligence.capability.goConfigure')}
    </Link>
  );
}

function RowIdentity({ row }: { row: CoverageRow }): ReactNode {
  const { t } = useI18n();
  const isExcluded = isServing(row.readiness) && !row.hintEligible;
  return (
    <div role="cell" className="min-w-0">
      <p className="text-sm font-medium text-text">{t(CAPABILITY_NAME_KEYS[row.id])}</p>
      <p className="mono text-[11px] text-muted">{row.id}</p>
      {isExcluded ? (
        <Badge tone="neutral" className="mt-1">
          {t('intelligence.capability.excludedBadge')}
        </Badge>
      ) : null}
    </div>
  );
}

function CoverageLine({ row }: { row: CoverageRow }): ReactNode {
  const { t } = useI18n();
  return (
    <li
      role="row"
      data-capability-row={row.id}
      className={`grid gap-2 sm:items-center ${LINE_BOX} ${GRID}`}
    >
      <RowIdentity row={row} />
      <div role="cell" className="space-y-1">
        <StatusBadge
          tone={readinessTone(row.readiness)}
          label={t(READINESS_LABEL_KEYS[row.readiness])}
          srPrefix={t('capability.readiness.srPrefix')}
          icon={GLYPHS[row.readiness]}
        />
        {isServing(row.readiness) ? null : <ConfigureLink />}
      </div>
      <div role="cell">
        <TierChips row={row} />
      </div>
      <Cell label={t('intelligence.capability.colHints')}>{row.hints}</Cell>
      <Cell label={t('intelligence.capability.colFollowed')}>{row.followed}</Cell>
      <Cell label={t('intelligence.capability.colUnmet')}>{row.unmet}</Cell>
    </li>
  );
}

function HeaderRow(): ReactNode {
  const { t } = useI18n();
  const heads = [
    ['intelligence.capability.colCapability', ''],
    ['intelligence.capability.colReadiness', ''],
    ['intelligence.capability.colTiers', ''],
    ['intelligence.capability.colHints', 'text-right'],
    ['intelligence.capability.colFollowed', 'text-right'],
    ['intelligence.capability.colUnmet', 'text-right'],
  ] as const;
  return (
    <div
      role="row"
      className={`label-caps hidden gap-2 border-b border-border px-3 pb-2 sm:grid ${GRID}`}
    >
      {heads.map(([key, align]) => (
        <span key={key} role="columnheader" className={align}>
          {t(key)}
        </span>
      ))}
    </div>
  );
}

export interface CapabilityCoverageCardProps {
  snapshot: CapabilitySnapshot;
}

/**
 * The six capabilities against what the router can actually serve: readiness, the tiers
 * allowed to use each one and what was offered, followed and left unmet in the window. A
 * capability that cannot be served links to where it is set up.
 */
export function CapabilityCoverageCard({ snapshot }: CapabilityCoverageCardProps): ReactNode {
  const { t } = useI18n();
  const { warnings, coverage } = snapshot;
  return (
    <Card>
      <CardHeader divided>
        <CardTitle
          description={t('intelligence.capability.coverageDescription', { days: snapshot.days })}
        >
          {t('intelligence.capability.coverageTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {warnings.includes('nothing_ready') ? (
          <CapabilityNotice tone="warning" code="nothing_ready">
            {t(WARNING_KEYS.nothing_ready)}
          </CapabilityNotice>
        ) : null}
        {warnings.includes('reflection_off_everywhere') ? (
          <CapabilityNotice tone="warning" code="reflection_off_everywhere">
            {t(WARNING_KEYS.reflection_off_everywhere)}
          </CapabilityNotice>
        ) : null}
        {coverage.length === 0 ? (
          <EmptyState compact title={t('intelligence.capability.coverageEmpty')} />
        ) : (
          <div role="table" aria-label={t('intelligence.capability.coverageTitle')}>
            <HeaderRow />
            <ul role="rowgroup" className="space-y-2 sm:space-y-0">
              {coverage.map((row) => (
                <CoverageLine key={row.id} row={row} />
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
