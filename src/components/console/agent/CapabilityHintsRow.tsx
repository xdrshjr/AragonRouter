'use client';

import { useId, type ReactNode } from 'react';
import type { AgentPrefs } from '@/components/console/agent/agent-types';
import {
  capabilityHintsBlock,
  type CapabilityHintsBlock,
} from '@/components/console/agent/agent-view';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const BLOCK_KEYS: Readonly<Record<CapabilityHintsBlock, MessageKey>> = {
  master: 'agent.capability.blockedMaster',
  memberOff: 'agent.capability.blockedMember',
  reflection: 'agent.capability.blockedReflection',
};

export interface CapabilityHintsRowProps {
  prefs: Pick<AgentPrefs, 'layerOn' | 'masterOn' | 'enabled' | 'reflection' | 'capabilityHints'>;
  pending: boolean;
  onChange: (capabilityHints: boolean) => void;
}

/**
 * "Capability hints": remind the member's Agent that the router can draw, narrate, film and
 * find media. Hints ride on the review step, so the row is greyed out, with the reason written
 * under it, whenever the Agent layer or the member's reviews are off.
 */
export function CapabilityHintsRow(props: CapabilityHintsRowProps): ReactNode {
  const { prefs, pending, onChange } = props;
  const { t } = useI18n();
  const reasonId = useId();
  const block = capabilityHintsBlock(prefs);
  const isBlocked = block !== null;
  return (
    <div data-capability-hints={isBlocked ? 'blocked' : 'available'} className="space-y-1">
      <Switch
        label={t('agent.capability.title')}
        description={t('agent.capability.title')}
        describedBy={`${reasonId}-hint${isBlocked ? ` ${reasonId}-block` : ''}`}
        checked={prefs.capabilityHints}
        disabled={isBlocked}
        pending={pending}
        onCheckedChange={onChange}
        className="min-h-10"
      />
      <p id={`${reasonId}-hint`} className="pl-[46px] text-xs leading-5 text-muted">
        {t('agent.capability.hint')}
      </p>
      {block !== null ? (
        <p id={`${reasonId}-block`} className="pl-[46px] text-xs leading-5 text-warning">
          {t(BLOCK_KEYS[block])}
        </p>
      ) : null}
    </div>
  );
}
