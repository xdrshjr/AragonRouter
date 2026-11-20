'use client';

import { useState, type ReactNode } from 'react';
import {
  FEATURE_KEYS,
  LEARNING_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  AGENT_FEATURES,
  LEARNING_MODES,
  type AgentConfigView,
  type LearningMode,
  type SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import {
  CONFIG_BOUNDS,
  diffConfig,
  isEmptyPatch,
} from '@/components/console/intelligence/intelligence-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SettingsTabProps {
  config: AgentConfigView;
  onSave: SaveConfig;
}

type Section = 'defaults' | 'userDefaults' | 'reflection' | 'gene' | 'memory' | 'inject' | 'breaker' | 'retention';

/** Rarely changed settings. Edits stay in a draft until saved; the server clamps the whole. */
export function SettingsTab({ config, onSave }: SettingsTabProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [draft, setDraft] = useState(config);
  const [isSaving, setIsSaving] = useState(false);
  const patch = diffConfig(draft, config);
  const dirty = !isEmptyPatch(patch);

  function set<S extends Section>(section: S, key: keyof AgentConfigView[S], value: unknown): void {
    setDraft((current) => ({ ...current, [section]: { ...current[section], [key]: value } }));
  }

  async function save(): Promise<void> {
    setIsSaving(true);
    const next = await onSave(patch, 'intelligence.advanced.saveFailed');
    setIsSaving(false);
    if (next) {
      setDraft(next);
      toasts.success('intelligence.advanced.saved');
    }
  }

  return (
    <div className="space-y-4">
      <h2 className="sr-only">{t('intelligence.advanced.title')}</h2>
      <p className="text-xs leading-5 text-muted">{t('intelligence.advanced.description')}</p>
      <PlacementCard draft={draft} set={set} />
      <MemoryGeneCard draft={draft} set={set} />
      <ReflectionBreakerCard draft={draft} set={set} />
      <DefaultsCard draft={draft} set={set} />
      <div className="sticky bottom-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2">
        <Button
          size="sm"
          disabled={!dirty}
          loading={isSaving}
          loadingLabel={t('common.state.working')}
          onClick={() => {
            void save();
          }}
        >
          {t('intelligence.advanced.save')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!dirty || isSaving}
          onClick={() => {
            setDraft(config);
          }}
        >
          {t('intelligence.advanced.revert')}
        </Button>
        {dirty ? <span className="text-xs text-warning">{t('intelligence.common.unsaved')}</span> : null}
      </div>
    </div>
  );
}

interface CardProps {
  draft: AgentConfigView;
  set: <S extends Section>(section: S, key: keyof AgentConfigView[S], value: unknown) => void;
}

function PlacementCard({ draft, set }: CardProps): ReactNode {
  const { t } = useI18n();
  const placement = draft.inject.placement;
  return (
    <Card>
      <CardHeader divided>
        <CardTitle>{t('intelligence.advanced.placement')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {(['tail', 'system'] as const).map((value) => (
          <label key={value} className="flex cursor-pointer items-start gap-2 text-sm leading-6 text-text">
            <input
              type="radio"
              name="placement"
              checked={placement === value}
              onChange={() => {
                set('inject', 'placement', value);
              }}
              className="mt-1.5 h-3.5 w-3.5 accent-[color:var(--brand)]"
            />
            <span>
              {value === 'tail'
                ? t('intelligence.advanced.placementTail')
                : t('intelligence.advanced.placementSystem')}
            </span>
          </label>
        ))}
        {placement === 'system' ? (
          <p role="note" className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-xs leading-5 text-warning">
            {t('intelligence.advanced.cacheWarning')}
          </p>
        ) : null}
        <div className="max-w-xs">
          <NumberField
            label={t('intelligence.advanced.totalBudget')}
            value={draft.inject.totalBudgetUnits}
            bounds={CONFIG_BOUNDS.totalBudgetUnits}
            onChange={(value) => {
              set('inject', 'totalBudgetUnits', value);
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function MemoryGeneCard({ draft, set }: CardProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader divided>
          <CardTitle>{t('intelligence.advanced.memoryTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <NumberField
            label={t('intelligence.advanced.memoryCap')}
            value={draft.memory.perUserCap}
            bounds={CONFIG_BOUNDS.memoryPerUserCap}
            onChange={(value) => {
              set('memory', 'perUserCap', value);
            }}
          />
          <NumberField
            label={t('intelligence.advanced.memoryBudget')}
            value={draft.memory.contextBudgetUnits}
            bounds={CONFIG_BOUNDS.memoryBudget}
            onChange={(value) => {
              set('memory', 'contextBudgetUnits', value);
            }}
          />
          <Switch
            label={t('intelligence.advanced.memoryCommands')}
            description={t('intelligence.advanced.memoryCommands')}
            checked={draft.memory.explicitCommands}
            onCheckedChange={(value) => {
              set('memory', 'explicitCommands', value);
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader divided>
          <CardTitle>{t('intelligence.advanced.geneTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <NumberField label={t('intelligence.advanced.geneTopK')} value={draft.gene.retrieveTopK}
            bounds={CONFIG_BOUNDS.geneTopK} onChange={(value) => { set('gene', 'retrieveTopK', value); }} />
          <NumberField label={t('intelligence.advanced.geneBodyTopK')} value={draft.gene.bodyTopK}
            bounds={CONFIG_BOUNDS.geneBodyTopK} onChange={(value) => { set('gene', 'bodyTopK', value); }} />
          <NumberField label={t('intelligence.advanced.geneBudget')} value={draft.gene.contextBudgetUnits}
            bounds={CONFIG_BOUNDS.geneBudget} onChange={(value) => { set('gene', 'contextBudgetUnits', value); }} />
          <NumberField label={t('intelligence.advanced.geneCap')} value={draft.gene.perUserCap}
            bounds={CONFIG_BOUNDS.genePerUserCap} onChange={(value) => { set('gene', 'perUserCap', value); }} />
          <NumberField label={t('intelligence.advanced.geneStale')} value={draft.gene.staleDays}
            bounds={CONFIG_BOUNDS.geneStaleDays} onChange={(value) => { set('gene', 'staleDays', value); }} />
          <NumberField label={t('intelligence.advanced.geneProbation')} value={draft.gene.probationDays}
            bounds={CONFIG_BOUNDS.geneProbationDays} onChange={(value) => { set('gene', 'probationDays', value); }} />
        </CardContent>
      </Card>
    </div>
  );
}

function ReflectionBreakerCard({ draft, set }: CardProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader divided>
          <CardTitle>{t('intelligence.advanced.reviewTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <NumberField label={t('intelligence.advanced.reviewTtl')} value={draft.reflection.ttlSec}
            bounds={CONFIG_BOUNDS.ttlSec} onChange={(value) => { set('reflection', 'ttlSec', value); }} />
          <Field label={t('intelligence.advanced.reviewWhen')}>
            <Select
              value={draft.reflection.when}
              options={[
                { value: 'agentic', label: t('intelligence.advanced.whenAgentic') },
                { value: 'always', label: t('intelligence.advanced.whenAlways') },
              ]}
              onChange={(event) => {
                set('reflection', 'when', event.target.value);
              }}
            />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader divided>
          <CardTitle>{t('intelligence.advanced.breakerTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <NumberField label={t('intelligence.advanced.breakerFailures')} value={draft.breaker.maxConsecutiveFailures}
            bounds={CONFIG_BOUNDS.breakerFailures} onChange={(value) => { set('breaker', 'maxConsecutiveFailures', value); }} />
          <NumberField label={t('intelligence.advanced.breakerCooldown')} value={draft.breaker.cooldownSec}
            bounds={CONFIG_BOUNDS.breakerCooldownSec} onChange={(value) => { set('breaker', 'cooldownSec', value); }} />
          <NumberField label={t('intelligence.advanced.retentionRuns')} value={draft.retention.runsDays}
            bounds={CONFIG_BOUNDS.runsDays} onChange={(value) => { set('retention', 'runsDays', value); }} />
        </CardContent>
      </Card>
    </div>
  );
}

function DefaultsCard({ draft, set }: CardProps): ReactNode {
  const { t } = useI18n();
  const modeOptions = LEARNING_MODES.map((mode) => ({ value: mode, label: t(LEARNING_KEYS[mode]) }));
  return (
    <Card>
      <CardHeader divided>
        <CardTitle>{t('intelligence.advanced.defaultsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs font-medium text-text">{t('intelligence.advanced.defaultsModels')}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {AGENT_FEATURES.map((feature) => (
              <Switch
                key={feature}
                size="sm"
                label={t(FEATURE_KEYS[feature])}
                description={t(FEATURE_KEYS[feature])}
                checked={draft.defaults[feature]}
                onCheckedChange={(value) => {
                  set('defaults', feature, value);
                }}
              />
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('intelligence.advanced.defaultsGeneLearning')}>
            <Select
              value={draft.userDefaults.geneLearning}
              options={modeOptions}
              onChange={(event) => {
                set('userDefaults', 'geneLearning', event.target.value as LearningMode);
              }}
            />
          </Field>
          <Field label={t('intelligence.advanced.defaultsMemoryLearning')}>
            <Select
              value={draft.userDefaults.memoryLearning}
              options={modeOptions}
              onChange={(event) => {
                set('userDefaults', 'memoryLearning', event.target.value as LearningMode);
              }}
            />
          </Field>
        </div>
      </CardContent>
    </Card>
  );
}
