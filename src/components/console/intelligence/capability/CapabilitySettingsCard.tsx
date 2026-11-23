'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  IntakeSection,
} from '@/components/console/intelligence/capability/CapabilityIntakeSection';
import {
  AdvancedSection,
  ExcludeSection,
  MasterSection,
  OriginSection,
  PassSection,
  SourcesSection,
} from '@/components/console/intelligence/capability/CapabilitySettingsParts';
import type {
  CapabilitySettings,
  CapabilitySnapshot,
} from '@/components/console/intelligence/capability/capability-types';
import {
  capabilityPatchOf,
  isPatchEmpty,
  originProblem,
  submitCapabilityPatch,
} from '@/components/console/intelligence/capability/capability-view';
import type { SaveConfig } from '@/components/console/intelligence/intelligence-types';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CapabilitySettingsCardProps {
  /** The stored settings (`config.capability`), which the server clamped. */
  settings: CapabilitySettings;
  /** The read model; `null` until it loaded (the origin and fast-model hints wait for it). */
  snapshot: CapabilitySnapshot | null;
  onSave: SaveConfig;
  /** Called after a successful save so the read model (warnings, coverage) is fetched again. */
  onSaved: () => void;
  onGoToFastModel: () => void;
  /** A fast model is set (`config.fast.target`); triage cannot run without one. */
  hasFastModel: boolean;
  /** The fast model's timeout: the cap on how long triage may make a request wait. */
  fastTimeoutMs: number;
}

interface SaveBarProps {
  isDirty: boolean;
  canSave: boolean;
  isSaving: boolean;
  onSave: () => void;
  onRevert: () => void;
}

/** Save is enabled only for a change the server would keep; revert drops the draft. */
function SaveBar({ isDirty, canSave, isSaving, onSave, onRevert }: SaveBarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="primary"
        className="min-h-10"
        disabled={!canSave}
        loading={isSaving}
        loadingLabel={t('common.state.working')}
        onClick={onSave}
      >
        {t('intelligence.capability.save')}
      </Button>
      <Button
        variant="ghost"
        className="min-h-10"
        disabled={!isDirty || isSaving}
        onClick={onRevert}
      >
        {t('intelligence.capability.revert')}
      </Button>
      {isDirty ? (
        <span role="status" className="text-xs text-warning">
          {t('intelligence.common.unsaved')}
        </span>
      ) : null}
    </div>
  );
}

interface SettingsDraft {
  draft: CapabilitySettings;
  change: (next: Partial<CapabilitySettings>) => void;
  revert: () => void;
  isDirty: boolean;
  /** Something changed and the origin is one the server would keep. */
  canSave: boolean;
  isSaving: boolean;
  save: () => Promise<void>;
}

/** The edits not yet saved, and the write that turns them into a configuration PATCH. */
function useSettingsDraft(props: CapabilitySettingsCardProps): SettingsDraft {
  const { settings, onSave, onSaved } = props;
  const toasts = useIntelligenceToasts();
  const [draft, setDraft] = useState(settings);
  const [isSaving, setIsSaving] = useState(false);
  useEffect(() => {
    setDraft(settings);
  }, [settings]);
  const isDirty = !isPatchEmpty(capabilityPatchOf(draft, settings));

  async function save(): Promise<void> {
    setIsSaving(true);
    const saved = await submitCapabilityPatch(draft, settings, onSave);
    setIsSaving(false);
    if (!saved) return;
    toasts.success('intelligence.capability.saved');
    onSaved();
  }

  return {
    draft,
    change: (next) => {
      setDraft((current) => ({ ...current, ...next }));
    },
    revert: () => {
      setDraft(settings);
    },
    isDirty,
    canSave: isDirty && originProblem(draft.publicOrigin) === null,
    isSaving,
    save,
  };
}

/**
 * The capability-awareness switches. Edits stay in a draft until saved through the shared
 * configuration PATCH, and the patch carries only the keys that changed; the save button is
 * enabled only when something changed and the origin is one the server would keep.
 */
export function CapabilitySettingsCard(props: CapabilitySettingsCardProps): ReactNode {
  const { snapshot, onGoToFastModel, hasFastModel, fastTimeoutMs } = props;
  const { t } = useI18n();
  const { draft, change, revert, isDirty, canSave, isSaving, save } = useSettingsDraft(props);
  const warnings = snapshot?.warnings ?? [];

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.capability.settingsDescription')}>
          {t('intelligence.capability.settingsTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <MasterSection draft={draft} change={change} />
        <SourcesSection
          draft={draft}
          change={change}
          warnings={warnings}
          onGoToFastModel={onGoToFastModel}
        />
        <IntakeSection
          draft={draft}
          change={change}
          hasFastModel={hasFastModel && !warnings.includes('no_fast_model')}
          fastTimeoutMs={fastTimeoutMs}
          onGoToFastModel={onGoToFastModel}
        />
        <PassSection draft={draft} change={change} />
        <OriginSection
          draft={draft}
          change={change}
          detectedOrigin={snapshot?.detectedOrigin}
          warnings={warnings}
        />
        <ExcludeSection draft={draft} change={change} />
        <AdvancedSection draft={draft} change={change} />
        <SaveBar
          isDirty={isDirty}
          canSave={canSave}
          isSaving={isSaving}
          onSave={() => {
            void save();
          }}
          onRevert={revert}
        />
      </CardContent>
    </Card>
  );
}
