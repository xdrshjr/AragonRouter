'use client';

import type { ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import { CapabilityHintsRow } from '@/components/console/agent/CapabilityHintsRow';
import { DataSection } from '@/components/console/agent/DataSection';
import type { AgentPrefs, LearningMode, PrefsPatch } from '@/components/console/agent/agent-types';
import { isoOf } from '@/components/console/agent/agent-view';
import type { PrefsController } from '@/components/console/agent/use-agent-query';
import { formatDateTimeShort } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

interface SwitchRow {
  field: 'reflection' | 'geneUse' | 'memoryUse' | 'skillUse';
  label: MessageKey;
  hint: MessageKey;
}

const USE_ROWS: readonly SwitchRow[] = [
  { field: 'reflection', label: 'agent.settings.useReflection', hint: 'agent.settings.useReflectionHint' },
  { field: 'geneUse', label: 'agent.settings.useGene', hint: 'agent.settings.useGeneHint' },
  { field: 'memoryUse', label: 'agent.settings.useMemory', hint: 'agent.settings.useMemoryHint' },
  { field: 'skillUse', label: 'agent.settings.useSkill', hint: 'agent.settings.useSkillHint' },
];

interface LearningRowProps {
  label: MessageKey;
  field: 'geneLearning' | 'memoryLearning';
  prefs: AgentPrefs;
  pending: boolean;
  onChange: (patch: PrefsPatch) => void;
}

function LearningRow({ label, field, prefs, pending, onChange }: LearningRowProps): ReactNode {
  const { t } = useI18n();
  const explicit = prefs[field];
  const shown: LearningMode = explicit ?? prefs.effective[field];
  const what = t(label);
  return (
    <div className="space-y-1.5" aria-busy={pending}>
      <p className="text-xs font-medium text-text">{what}</p>
      <Tabs
        size="sm"
        label={t('agent.settings.learningGroup', { what })}
        value={shown}
        onChange={(value) => onChange({ [field]: value })}
        items={[
          { value: 'off', label: t('agent.settings.learningOff'), disabled: pending },
          { value: 'suggest', label: t('agent.settings.learningSuggest'), disabled: pending },
          { value: 'auto', label: t('agent.settings.learningAuto'), disabled: pending },
        ]}
      />
      {explicit === null && prefs.onboarded ? (
        <p className="text-[11px] text-muted">{t('agent.settings.learningInherited')}</p>
      ) : null}
    </div>
  );
}

function PrivacyCard({ prefs }: { prefs: AgentPrefs }): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="space-y-3">
      <h3 className="text-sm font-semibold text-text">{t('agent.settings.privacyTitle')}</h3>
      <p className="text-xs leading-5 text-muted">
        {prefs.fast
          ? t('agent.settings.privacyFast', { label: prefs.fast.label, provider: prefs.fast.providerName })
          : t('agent.settings.privacyNoFast')}
      </p>
      <div className="space-y-1.5">
        <h4 className="text-xs font-medium text-text">{t('agent.settings.privacyRevealsTitle')}</h4>
        {prefs.reveals.length === 0 ? (
          <p className="text-xs text-muted">{t('agent.settings.privacyRevealsEmpty')}</p>
        ) : (
          <ul className="space-y-0.5 text-xs text-muted">
            {prefs.reveals.slice(0, 10).map((at) => (
              <li key={at}>{t('agent.settings.privacyRevealEntry', { date: formatDateTimeShort(isoOf(at)) })}</li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export interface SettingsTabProps {
  controller: PrefsController;
  onErased: () => void;
}

/** Use, learning, chat command, privacy and data: every switch is optimistic and rolls back. */
export function SettingsTab({ controller, onErased }: SettingsTabProps): ReactNode {
  const { t } = useI18n();
  const prefs = controller.prefs;
  if (prefs === null) return null;
  const change = (patch: PrefsPatch): void => {
    void controller.update(patch);
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-text">{t('agent.settings.useTitle')}</h3>
          {USE_ROWS.map((row) => (
            <Switch
              key={row.field}
              label={t(row.label)}
              description={t(row.hint)}
              checked={prefs[row.field]}
              pending={controller.pending.has(row.field)}
              onCheckedChange={(checked) => change({ [row.field]: checked })}
            />
          ))}
          <CapabilityHintsRow
            prefs={prefs}
            pending={controller.pending.has('capabilityHints')}
            onChange={(capabilityHints) => change({ capabilityHints })}
          />
        </Card>
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-text">{t('agent.settings.learningTitle')}</h3>
          <LearningRow
            label="agent.settings.learningGene"
            field="geneLearning"
            prefs={prefs}
            pending={controller.pending.has('geneLearning')}
            onChange={change}
          />
          <LearningRow
            label="agent.settings.learningMemory"
            field="memoryLearning"
            prefs={prefs}
            pending={controller.pending.has('memoryLearning')}
            onChange={change}
          />
          <p className="text-[11px] leading-4 text-muted">
            {prefs.onboarded ? t('agent.settings.learningNote') : t('agent.settings.learningNotChosen')}
          </p>
        </Card>
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-text">{t('agent.settings.commandsTitle')}</h3>
          <Switch
            label={t('agent.settings.commandsToggle')}
            description={t('agent.settings.commandsHint')}
            checked={prefs.explicitCommands}
            pending={controller.pending.has('explicitCommands')}
            onCheckedChange={(checked) => change({ explicitCommands: checked })}
          />
          <code className="mono block rounded-md bg-surface-2 px-3 py-2 text-xs text-text">
            {t('agent.settings.commandsExample')}
          </code>
        </Card>
      </div>
      <div className="space-y-4">
        <PrivacyCard prefs={prefs} />
        <DataSection onErased={onErased} />
      </div>
    </div>
  );
}
