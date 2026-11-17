'use client';

import type { ReactNode } from 'react';
import { Card, CardTitle } from '@/components/ui/Card';
import type { CapabilityId } from '@/components/console/capability-types';
import { formatLatency, formatNumber } from '@/components/console/format';
import { capabilityName } from '@/components/console/media/media-copy';
import type { StatsByCapability } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

export interface CapabilityUsageCardProps {
  /** `StatsPayload.byCapability`; absent until the window holds a media call. */
  rows: readonly StatsByCapability[] | undefined;
}

/** What one quota unit of each capability is called in the usage column. */
const USAGE_UNIT_KEYS: Readonly<Record<CapabilityId, MessageKey>> = {
  ai_image: 'media.overview.unitsImage',
  ai_video: 'media.overview.unitsVideo',
  tts: 'media.overview.unitsThousandChars',
  image_search: 'media.overview.unitsSearch',
  video_search: 'media.overview.unitsSearch',
  audio_search: 'media.overview.unitsSearch',
};

const NO_FIGURE = '—';

/**
 * The units a capability used in the window, with its unit name. A window that holds only rows
 * from before the server counted units has no figure, which is not the same as zero units.
 * A capability this console has no unit name for still shows its number.
 */
function usageText(t: Translate, row: StatsByCapability): string {
  if (typeof row.units !== 'number') return NO_FIGURE;
  const amount = formatNumber(row.units);
  const key = (USAGE_UNIT_KEYS as Readonly<Record<string, MessageKey | undefined>>)[
    row.capability
  ];
  return key === undefined ? amount : `${amount} ${t(key)}`;
}

/**
 * Media usage on the administrator overview: calls, errors, the quota units consumed and the
 * median latency of each capability in the selected window. It is hidden when the payload
 * carries no `byCapability`, so a gateway that only relays chat keeps the overview as it was.
 */
export function CapabilityUsageCard({ rows }: CapabilityUsageCardProps): ReactNode {
  const { t } = useI18n();
  if (rows === undefined || rows.length === 0) return null;
  return (
    <Card>
      <CardTitle description={t('media.overview.description')}>
        {t('media.overview.title')}
      </CardTitle>
      <table className="mt-3 w-full text-left text-xs" aria-label={t('media.overview.tableLabel')}>
        <thead>
          <tr className="text-muted">
            <th scope="col" className="py-1 pr-2 font-medium" />
            <th scope="col" className="py-1 pr-2 text-right font-medium">
              {t('media.overview.calls')}
            </th>
            <th scope="col" className="py-1 pr-2 text-right font-medium">
              {t('media.overview.errors')}
            </th>
            <th scope="col" className="py-1 pr-2 text-right font-medium">
              {t('media.overview.units')}
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              {t('media.overview.latency')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.capability} className="border-t border-border">
              <th scope="row" className="py-1.5 pr-2 font-medium text-text">
                {capabilityName(t, row.capability)}
              </th>
              <td className="tabular py-1.5 pr-2 text-right">{formatNumber(row.requests)}</td>
              <td className="tabular py-1.5 pr-2 text-right">{formatNumber(row.errors)}</td>
              <td className="tabular py-1.5 pr-2 text-right">{usageText(t, row)}</td>
              <td className="tabular py-1.5 text-right text-muted">
                {formatLatency(row.p50LatencyMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
