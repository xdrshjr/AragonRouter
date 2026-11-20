'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type {
  AgentConfigPatch,
  AgentConfigView,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import {
  CONFIG_BOUNDS,
  poolWarning,
} from '@/components/console/intelligence/intelligence-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceSettingsCardProps {
  config: AgentConfigView;
  onSave: SaveConfig;
  /** The stored settings changed (the table re-measures what fits the budget). */
  onSaved: () => void;
}

interface SettingsDraft {
  enabled: boolean;
  budgetUnits: number;
  retrieveTopK: number;
  totalBudgetUnits: number;
}

function draftOf(config: AgentConfigView): SettingsDraft {
  return { ...config.guidance, totalBudgetUnits: config.inject.totalBudgetUnits };
}

/** Only what changed: the server deep-merges, so an untouched field is never rewritten. */
export function patchOf(draft: SettingsDraft, config: AgentConfigView): AgentConfigPatch {
  const base = draftOf(config);
  const guidance: NonNullable<AgentConfigPatch['guidance']> = {};
  if (draft.enabled !== base.enabled) guidance.enabled = draft.enabled;
  if (draft.budgetUnits !== base.budgetUnits) guidance.budgetUnits = draft.budgetUnits;
  if (draft.retrieveTopK !== base.retrieveTopK) guidance.retrieveTopK = draft.retrieveTopK;
  const patch: AgentConfigPatch = {};
  if (Object.keys(guidance).length > 0) patch.guidance = guidance;
  if (draft.totalBudgetUnits !== base.totalBudgetUnits) {
    patch.inject = { totalBudgetUnits: draft.totalBudgetUnits };
  }
  return patch;
}

function PoolNotice({ draft, config, onApply }: {
  draft: SettingsDraft;
  config: AgentConfigView;
  onApply: (total: number) => void;
}): ReactNode {
  const { t } = useI18n();
  const warning = poolWarning({
    memory: config.memory,
    gene: config.gene,
    guidance: draft,
    inject: { ...config.inject, totalBudgetUnits: draft.totalBudgetUnits },
  });
  if (!warning) return null;
  return (
    <div
      role="note"
      className="space-y-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2"
    >
      <p className="text-xs leading-5 text-warning">
        {t('intelligence.guidance.poolWarning', { sum: warning.sum, total: warning.total })}
      </p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          onApply(warning.suggestedTotal);
        }}
      >
        {t('intelligence.guidance.poolSuggest', { total: warning.suggestedTotal })}
      </Button>
    </div>
  );
}

/**
 * The delivery switch and the two budgets of organization guidance. Edits stay in a draft
 * until saved (through the shared configuration PATCH); the pool warning's suggestion only
 * fills the total-budget box and never saves by itself.
 */
export function GuidanceSettingsCard(props: GuidanceSettingsCardProps): ReactNode {
  const { config, onSave, onSaved } = props;
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [draft, setDraft] = useState(() => draftOf(config));
  const [isSaving, setIsSaving] = useState(false);
  useEffect(() => {
    setDraft(draftOf(config));
  }, [config]);
  const patch = patchOf(draft, config);
  const dirty = Object.keys(patch).length > 0;
  const change = (next: Partial<SettingsDraft>): void => {
    setDraft((current) => ({ ...current, ...next }));
  };

  async function save(): Promise<void> {
    setIsSaving(true);
    const saved = await onSave(patch, 'intelligence.guidance.saveFailed');
    setIsSaving(false);
    if (!saved) return;
    toasts.success('intelligence.guidance.saved');
    onSaved();
  }

  return (
    <Card>
      <CardHeader divided>
        <CardTitle>{t('intelligence.guidance.settingsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs leading-5 text-muted">{t('intelligence.guidance.zeroEffect')}</p>
        <Switch
          label={t('intelligence.guidance.enabledAria')}
          description={t('intelligence.guidance.enabledLabel')}
          checked={draft.enabled}
          onCheckedChange={(enabled) => {
            change({ enabled });
          }}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField
            label={t('intelligence.guidance.budgetLabel')}
            hint={t('intelligence.guidance.budgetHint')}
            value={draft.budgetUnits}
            bounds={CONFIG_BOUNDS.guidanceBudget}
            onChange={(budgetUnits) => {
              change({ budgetUnits });
            }}
          />
          <NumberField
            label={t('intelligence.guidance.topKLabel')}
            hint={t('intelligence.guidance.topKHint')}
            value={draft.retrieveTopK}
            bounds={CONFIG_BOUNDS.guidanceTopK}
            onChange={(retrieveTopK) => {
              change({ retrieveTopK });
            }}
          />
          <NumberField
            label={t('intelligence.guidance.totalLabel')}
            value={draft.totalBudgetUnits}
            bounds={CONFIG_BOUNDS.totalBudgetUnits}
            onChange={(totalBudgetUnits) => {
              change({ totalBudgetUnits });
            }}
          />
        </div>
        <PoolNotice
          draft={draft}
          config={config}
          onApply={(totalBudgetUnits) => {
            change({ totalBudgetUnits });
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={!dirty}
            loading={isSaving}
            loadingLabel={t('common.state.working')}
            onClick={() => {
              void save();
            }}
          >
            {t('intelligence.guidance.save')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!dirty || isSaving}
            onClick={() => {
              setDraft(draftOf(config));
            }}
          >
            {t('intelligence.guidance.revert')}
          </Button>
          {dirty ? <span className="text-xs text-warning">{t('intelligence.common.unsaved')}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}
