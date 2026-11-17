'use client';

import type { ReactNode } from 'react';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import {
  EGRESS_MODES, NODE_STRATEGIES, type AirportPublic, type EgressMode, type NodeStrategy,
} from '@/components/console/types';
import { AirportPicker } from '@/components/console/airports/AirportPicker';
import type { EgressDraft } from '@/components/console/airports/egress-draft';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface ChoiceKeys {
  label: MessageKey;
  hint: MessageKey;
}

const MODE_KEYS: Readonly<Record<EgressMode, ChoiceKeys>> = {
  direct: { label: 'egress.mode.direct', hint: 'egress.mode.directHint' },
  airport: { label: 'egress.mode.airport', hint: 'egress.mode.airportHint' },
};

const STRATEGY_KEYS: Readonly<Record<NodeStrategy, ChoiceKeys>> = {
  failover: { label: 'egress.strategy.failover', hint: 'egress.strategy.failoverHint' },
  'round-robin': {
    label: 'egress.strategy.roundRobin',
    hint: 'egress.strategy.roundRobinHint',
  },
  random: { label: 'egress.strategy.random', hint: 'egress.strategy.randomHint' },
};

export interface EgressFieldsProps {
  draft: EgressDraft;
  airports: readonly AirportPublic[];
  /** The node a pin names, shown while one is set; `null` when nothing is pinned. */
  pinnedName: string | null;
  disabled: boolean;
}

/** The fields that only matter once the pool is an airport pool. */
function AirportModeFields(props: EgressFieldsProps): ReactNode {
  const { draft, airports, pinnedName, disabled } = props;
  const { t } = useI18n();
  return (
    <>
      {pinnedName === null ? null : (
        <p className="text-[11px] leading-4 text-muted">
          {t('egress.pinned', { name: pinnedName })}
        </p>
      )}
      <AirportPicker
        airports={airports}
        selected={draft.selected}
        disabled={disabled}
        onToggle={draft.toggle}
        onMove={draft.move}
      />
      <div>
        <label className="label-caps" htmlFor="egress-strategy">
          {t('egress.strategy.label')}
        </label>
        <Select
          id="egress-strategy"
          value={draft.strategy}
          disabled={disabled}
          options={NODE_STRATEGIES.map((value) => ({
            value,
            label: t(STRATEGY_KEYS[value].label),
          }))}
          onChange={(event) => {
            const next = event.target.value;
            draft.setStrategy(next === 'round-robin' || next === 'random' ? next : 'failover');
          }}
        />
        <p className="mt-1 text-[11px] leading-4 text-muted">
          {t(STRATEGY_KEYS[draft.strategy].hint)}
        </p>
      </div>
      <div className="space-y-1">
        <Switch
          checked={draft.isDirectFallbackAllowed}
          disabled={disabled}
          label={t('egress.fallback.label')}
          description={t('egress.fallback.label')}
          onCheckedChange={draft.setDirectFallbackAllowed}
        />
        <p className="text-[11px] leading-4 text-warning">{t('egress.fallback.warning')}</p>
      </div>
    </>
  );
}

/** The body of the egress dialog: the mode, and for an airport pool the pool itself. */
export function EgressFields(props: EgressFieldsProps): ReactNode {
  const { draft, disabled } = props;
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <div>
        <label className="label-caps" htmlFor="egress-mode">
          {t('egress.mode.label')}
        </label>
        <Select
          id="egress-mode"
          value={draft.mode}
          disabled={disabled}
          options={EGRESS_MODES.map((value) => ({ value, label: t(MODE_KEYS[value].label) }))}
          onChange={(event) => {
            draft.setMode(event.target.value === 'airport' ? 'airport' : 'direct');
          }}
        />
        <p className="mt-1 text-[11px] leading-4 text-muted">{t(MODE_KEYS[draft.mode].hint)}</p>
      </div>
      {draft.mode === 'airport' ? (
        <AirportModeFields {...props} />
      ) : (
        <p className="text-xs leading-5 text-muted">{t('egress.directNote')}</p>
      )}
    </div>
  );
}
