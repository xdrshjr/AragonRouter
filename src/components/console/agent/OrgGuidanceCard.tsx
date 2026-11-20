'use client';

import type { ReactNode } from 'react';
import { getMemberGuidance } from '@/components/console/api';
import type { AgentOverview, MemberGuidance } from '@/components/console/agent/agent-types';
import { guidanceBlockReason, type GuidanceBlock } from '@/components/console/agent/agent-view';
import { useAgentQuery } from '@/components/console/agent/use-agent-query';
import { Badge } from '@/components/ui/Badge';
import type { MessageKey } from '@/i18n/types';
import { useI18n } from '@/i18n/LocaleProvider';

const REASON_KEYS: Readonly<Record<GuidanceBlock, MessageKey>> = {
  layer: 'agent.org.reasonLayer',
  master: 'agent.org.reasonMaster',
  noModels: 'agent.org.reasonNoModels',
  off: 'agent.org.reasonOff',
};

export interface OrgGuidanceViewProps {
  data: MemberGuidance;
  /** Why nothing is delivered right now; only read when `data.applies` is false. */
  reason: GuidanceBlock;
}

/** The read-only list: what the administrator published for this member, and whether it flows. */
export function OrgGuidanceView({ data, reason }: OrgGuidanceViewProps): ReactNode {
  const { t } = useI18n();
  return (
    <details className="group rounded-lg border border-border bg-surface px-4 py-3" data-org-guidance="true">
      <summary className="flex cursor-pointer select-none flex-wrap items-center gap-2 text-sm font-semibold text-text outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
        <span>{t('agent.org.title')}</span>
        {data.items.length > 0 ? (
          <Badge tone="brand">{t('agent.org.summary', { count: data.items.length })}</Badge>
        ) : null}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs leading-5 text-muted">{t('agent.org.description')}</p>
        {data.applies ? null : (
          <p role="status" className="rounded-md border border-border bg-surface-2 px-3 py-2 text-xs leading-5 text-muted" data-org-blocked={reason}>
            {t('agent.org.notApplied')} {t(REASON_KEYS[reason])}
          </p>
        )}
        {data.items.length === 0 ? (
          <p className="text-xs text-muted">{t('agent.org.empty')}</p>
        ) : (
          <ul className="space-y-3">
            {data.items.map((item) => (
              <li key={item.id} className="space-y-1" data-org-entry={item.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-text">{item.title}</span>
                  {item.always ? <Badge tone="brand">{t('agent.org.always')}</Badge> : null}
                </div>
                <p className="whitespace-pre-wrap break-words text-xs leading-5 text-muted">{item.body}</p>
                <p className="text-[11px] text-muted">
                  {t('agent.org.models', {
                    models: item.modelNames === 'all' ? t('agent.org.allModels') : item.modelNames.join(', '),
                  })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

export interface OrgGuidanceCardProps {
  overview: Pick<AgentOverview, 'layerOn' | 'masterOn' | 'enabledModels'>;
}

/** Loads the member's guidance on its own, so a failure here never blanks the overview. */
export function OrgGuidanceCard({ overview }: OrgGuidanceCardProps): ReactNode {
  const { t } = useI18n();
  const query = useAgentQuery((signal) => getMemberGuidance(signal), []);
  if (query.loading || !query.data) {
    return query.error ? (
      <p role="alert" className="text-xs text-muted">
        {t('agent.org.loadFailed')}
      </p>
    ) : null;
  }
  return <OrgGuidanceView data={query.data} reason={guidanceBlockReason(overview)} />;
}
