'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { updateCapabilityProvider } from '@/components/console/api';
import type { PresetDto, ProviderDto } from '@/components/console/capability-types';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import { ProviderDetailsFields } from '@/components/console/capabilities/ProviderFormSections';
import {
  buildUpdatePayload,
  draftFromProvider,
  isDraftValid,
  isPatchEmpty,
  validateDraft,
  type ProviderDraft,
} from '@/components/console/capabilities/provider-form';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ProviderSettingsFormProps {
  provider: ProviderDto;
  preset: PresetDto | undefined;
  /** Called with the saved upstream so the lists refetch. */
  onSaved: (provider: ProviderDto) => void;
}

/** The edit draft, its problems and the `PATCH` that sends only what changed. */
function useSettingsForm({ provider, preset, onSaved }: ProviderSettingsFormProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [draft, setDraft] = useState<ProviderDraft>(() => draftFromProvider(provider, preset));
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [showsProblems, setShowsProblems] = useState(false);

  // A fresher copy of the upstream (after a save or a refetch) replaces the draft.
  useEffect(() => {
    setDraft(draftFromProvider(provider, preset));
    setShowsProblems(false);
  }, [provider, preset]);

  const problems = validateDraft(draft, preset);
  const patch = buildUpdatePayload(provider, draft, preset);

  async function save(): Promise<void> {
    if (!isDraftValid(problems)) {
      setShowsProblems(true);
      return;
    }
    setIsSaving(true);
    setFailure(null);
    try {
      const saved = await updateCapabilityProvider(provider.id, patch);
      toast.push({ title: t('capability.provider.saved'), tone: 'success' });
      onSaved(saved);
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.provider.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  function revert(): void {
    setDraft(draftFromProvider(provider, preset));
    setShowsProblems(false);
  }

  const isUnchanged = isPatchEmpty(patch);
  return { draft, setDraft, isSaving, failure, showsProblems, problems, isUnchanged, save, revert };
}

/**
 * The drawer's settings section: every field of the upstream, editable. Save sends only the
 * fields that changed and stays disabled until something has; the preset is fixed (changing
 * product means a new upstream), so it is shown, not offered.
 */
export function ProviderSettingsForm(props: ProviderSettingsFormProps): ReactNode {
  const { t } = useI18n();
  const form = useSettingsForm(props);
  if (!props.preset) {
    return <p className="text-sm text-muted">{t('capability.provider.presetMissing')}</p>;
  }
  return (
    <div className="space-y-4">
      <ProviderDetailsFields
        draft={form.draft}
        preset={props.preset}
        problems={form.showsProblems ? form.problems : { fields: {}, params: {} }}
        isBusy={form.isSaving}
        onChange={form.setDraft}
      />
      {form.failure !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {form.failure}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={form.isSaving || form.isUnchanged}
          onClick={form.revert}
        >
          {t('capability.provider.revert')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          loading={form.isSaving}
          loadingLabel={t('common.state.working')}
          disabled={form.isUnchanged}
          onClick={() => {
            void form.save();
          }}
        >
          {t('capability.provider.save')}
        </Button>
      </div>
    </div>
  );
}
