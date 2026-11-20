'use client';

import type { ReactNode } from 'react';
import type { AgentStats } from '@/components/console/intelligence/intelligence-types';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CompatCardProps {
  stats: AgentStats | null;
  onGoTab: (tab: TabId) => void;
}

/**
 * Passive evidence about how the upstreams take the injected block (spec P2-6.3, P2-7): models
 * whose injected requests keep coming back 400/422, and wrapper tags clients send that neither
 * list knows. It only informs; the way out is the check in the model drawer.
 */
export function CompatCard({ stats, onGoTab }: CompatCardProps): ReactNode {
  const { t } = useI18n();
  const compat = stats?.compat;
  const suspects = compat?.suspects ?? [];
  const tags = compat?.unknownTags ?? [];
  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.compat.subtitle')}>
          {t('intelligence.compat.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {suspects.length === 0 ? (
          <p className="text-sm text-muted">{t('intelligence.compat.none')}</p>
        ) : (
          <ul className="space-y-2" aria-label={t('intelligence.compat.suspectsLabel')}>
            {suspects.map((row) => (
              <li
                key={row.modelId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2"
              >
                <span className="min-w-0 space-y-0.5">
                  <span className="block truncate font-mono text-sm text-text">{row.modelId}</span>
                  <span className="tabular block text-xs text-muted">
                    {t('intelligence.compat.counts', { rejected: row.rejected, accepted: row.accepted })}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onGoTab('models');
                  }}
                >
                  {t('intelligence.compat.check')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {suspects.length > 0 ? (
          <p className="text-[11px] leading-4 text-muted">{t('intelligence.compat.suspectNote')}</p>
        ) : null}
        {tags.length > 0 ? (
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-text">{t('intelligence.compat.tagsTitle')}</h4>
            <ul className="flex flex-wrap gap-1.5" aria-label={t('intelligence.compat.tagsTitle')}>
              {tags.map((tag) => (
                <li key={tag.tag}>
                  <Badge size="sm" mono tone="info">
                    {`<${tag.tag}> ${tag.count}`}
                  </Badge>
                </li>
              ))}
            </ul>
            <p className="text-[11px] leading-4 text-muted">{t('intelligence.compat.tagsHint')}</p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
