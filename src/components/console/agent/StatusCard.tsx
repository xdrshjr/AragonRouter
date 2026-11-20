'use client';

import type { ReactNode } from 'react';
import { Info, PauseCircle } from 'lucide-react';
import type { AgentPrefs } from '@/components/console/agent/agent-types';
import type { BannerKind } from '@/components/console/agent/agent-view';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const TITLES: Readonly<Record<BannerKind, MessageKey>> = {
  layerOff: 'agent.banner.layerOffTitle',
  masterOff: 'agent.banner.masterOffTitle',
  disabled: 'agent.banner.disabledTitle',
  noModels: 'agent.banner.noModelsTitle',
};

const BODIES: Readonly<Record<BannerKind, MessageKey>> = {
  layerOff: 'agent.banner.layerOffBody',
  masterOff: 'agent.banner.masterOffBody',
  disabled: 'agent.banner.disabledBody',
  noModels: 'agent.banner.noModelsBody',
};

export interface StatusCardProps {
  kind: BannerKind;
  prefs: AgentPrefs;
}

/**
 * The one banner above the tabs. Only a single state is ever shown (the caller resolves the
 * precedence), and it always says what the member can still do.
 */
export function StatusCard({ kind, prefs }: StatusCardProps): ReactNode {
  const { t } = useI18n();
  const paused = kind === 'disabled';
  const Icon = paused ? PauseCircle : Info;
  return (
    <div
      role="status"
      data-banner={kind}
      className={cn(
        'flex items-start gap-3 rounded-lg border p-4',
        paused
          ? 'border-warning/40 bg-[color:var(--warning-soft)]'
          : 'border-border bg-surface-2',
      )}
    >
      <Icon
        aria-hidden="true"
        size={16}
        className={cn('mt-0.5 shrink-0', paused ? 'text-warning' : 'text-muted')}
      />
      <div className="min-w-0 space-y-1 text-xs leading-5">
        <p className="text-sm font-medium text-text">{t(TITLES[kind])}</p>
        {paused && prefs.disabledReason ? (
          <p className="text-text">{t('agent.banner.disabledReason', { reason: prefs.disabledReason })}</p>
        ) : null}
        <p className="text-muted">{t(BODIES[kind])}</p>
      </div>
    </div>
  );
}
