'use client';

import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { createCapabilityProvider } from '@/components/console/api';
import type {
  CapabilityAdminDto,
  CapabilityId,
  PresetDto,
  ProviderDto,
} from '@/components/console/capability-types';
import { CAPABILITY_IDS } from '@/components/console/capability-types';
import {
  describeFailure,
  isKeyOnlyProbe,
  pickLabel,
} from '@/components/console/capabilities/capability-copy';
import {
  ChoiceCards,
  ProviderDetailsFields,
  type ChoiceItem,
} from '@/components/console/capabilities/ProviderFormSections';
import {
  applyPreset,
  buildCreatePayload,
  emptyDraft,
  isDraftValid,
  validateDraft,
  type ProviderDraft,
} from '@/components/console/capabilities/provider-form';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Locale } from '@/i18n/types';

type Step = 'capability' | 'preset' | 'details';

const STEP_ORDER: readonly Step[] = ['capability', 'preset', 'details'];

export interface ProviderFormDialogProps {
  open: boolean;
  capabilities: readonly CapabilityAdminDto[];
  presets: readonly PresetDto[];
  /** Preselected when the form opens from a capability row; the first step is then skipped. */
  initialCapabilityId: CapabilityId | null;
  onClose: () => void;
  /** Called with the new upstream; the panel opens its drawer on the credential pool. */
  onCreated: (provider: ProviderDto) => void;
}

/** The capability cards of step 1, named in the viewer's language. */
function capabilityItems(
  capabilities: readonly CapabilityAdminDto[],
  locale: Locale,
): ChoiceItem[] {
  return CAPABILITY_IDS.map((id) => {
    const found = capabilities.find((capability) => capability.id === id);
    return { value: id, title: found ? pickLabel(found.label, locale) : id };
  });
}

/** A capability with a single preset has nothing to choose: take it, and name the upstream. */
function useSinglePreset(
  step: Step,
  capabilityPresets: readonly PresetDto[],
  presetId: string | null,
  setDraft: Dispatch<SetStateAction<ProviderDraft>>,
): void {
  const { locale } = useI18n();
  useEffect(() => {
    const only = capabilityPresets.length === 1 ? capabilityPresets[0] : undefined;
    if (step !== 'preset' || presetId !== null || only === undefined) return;
    setDraft((current) => ({ ...applyPreset(current, only), name: pickLabel(only.label, locale) }));
  }, [capabilityPresets, presetId, locale, step, setDraft]);
}

/** The wizard's state: the step, the draft and the submit; each opening starts clean. */
function useWizard(props: ProviderFormDialogProps) {
  const { open, presets, initialCapabilityId, onCreated } = props;
  const { t } = useI18n();
  const [step, setStep] = useState<Step>('capability');
  const [draft, setDraft] = useState<ProviderDraft>(emptyDraft());
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [showsProblems, setShowsProblems] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(emptyDraft(initialCapabilityId));
    setStep(initialCapabilityId === null ? 'capability' : 'preset');
    setFailure(null);
    setShowsProblems(false);
  }, [open, initialCapabilityId]);

  const capabilityPresets = useMemo(
    () => presets.filter((preset) => preset.capabilityId === draft.capabilityId),
    [presets, draft.capabilityId],
  );
  const preset = presets.find((candidate) => candidate.id === draft.presetId);

  useSinglePreset(step, capabilityPresets, draft.presetId, setDraft);

  const problems = validateDraft(draft, preset);

  async function create(): Promise<void> {
    if (!preset) return;
    if (!isDraftValid(problems)) {
      setShowsProblems(true);
      return;
    }
    setIsSaving(true);
    setFailure(null);
    try {
      onCreated(await createCapabilityProvider(buildCreatePayload(draft, preset)));
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.form.createFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  return {
    step,
    setStep,
    draft,
    setDraft,
    isSaving,
    failure,
    showsProblems,
    problems,
    preset,
    capabilityPresets,
    create,
  };
}

type Wizard = ReturnType<typeof useWizard>;

function WizardFooter({ wizard, onClose }: { wizard: Wizard; onClose: () => void }): ReactNode {
  const { t } = useI18n();
  const { step, isSaving } = wizard;
  const index = STEP_ORDER.indexOf(step);
  const chosen = step === 'capability' ? wizard.draft.capabilityId : wizard.draft.presetId;
  const canAdvance = chosen !== null;
  return (
    <>
      <Button variant="secondary" size="sm" onClick={onClose} disabled={isSaving}>
        {t('common.actions.cancel')}
      </Button>
      {index > 0 ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={isSaving}
          onClick={() => {
            wizard.setStep(STEP_ORDER[index - 1] ?? 'capability');
          }}
        >
          {t('capability.form.back')}
        </Button>
      ) : null}
      {step === 'details' ? (
        <Button
          variant="primary"
          size="sm"
          loading={isSaving}
          loadingLabel={t('capability.form.creating')}
          onClick={() => {
            void wizard.create();
          }}
        >
          {t('capability.form.create')}
        </Button>
      ) : (
        <Button
          variant="primary"
          size="sm"
          disabled={!canAdvance}
          onClick={() => {
            wizard.setStep(STEP_ORDER[index + 1] ?? 'details');
          }}
        >
          {t('capability.form.next')}
        </Button>
      )}
    </>
  );
}

interface PresetStepProps {
  wizard: Wizard;
  presets: readonly PresetDto[];
}

function PresetStep({ wizard, presets }: PresetStepProps): ReactNode {
  const { t, locale } = useI18n();
  const { preset, draft } = wizard;
  return (
    <div className="space-y-3">
      <ChoiceCards
        label={t('capability.form.pickPreset')}
        items={wizard.capabilityPresets.map((candidate) => ({
          value: candidate.id,
          title: pickLabel(candidate.label, locale),
          description: candidate.probeSummary,
        }))}
        value={draft.presetId}
        onChange={(value) => {
          const chosen = presets.find((candidate) => candidate.id === value);
          if (chosen) wizard.setDraft(applyPreset(draft, chosen));
        }}
      />
      <p className="text-xs leading-5 text-muted">{t('capability.form.presetNote')}</p>
      {preset && isKeyOnlyProbe(preset.id) ? (
        <p className="text-xs leading-5 text-muted">{t('capability.form.arkKeyNote')}</p>
      ) : null}
    </div>
  );
}

interface WizardBodyProps {
  wizard: Wizard;
  props: ProviderFormDialogProps;
}

function WizardBody({ wizard, props }: WizardBodyProps): ReactNode {
  const { t, locale } = useI18n();
  const { step, draft, preset } = wizard;
  if (step === 'capability') {
    return (
      <ChoiceCards
        label={t('capability.form.pickCapability')}
        items={capabilityItems(props.capabilities, locale)}
        value={draft.capabilityId}
        onChange={(value) => {
          wizard.setDraft(emptyDraft(value as CapabilityId));
        }}
      />
    );
  }
  if (step === 'preset') return <PresetStep wizard={wizard} presets={props.presets} />;
  if (!preset) return null;
  return (
    <ProviderDetailsFields
      draft={draft}
      preset={preset}
      problems={wizard.showsProblems ? wizard.problems : { fields: {}, params: {} }}
      isBusy={wizard.isSaving}
      onChange={wizard.setDraft}
    />
  );
}

/**
 * The "new upstream" form in three steps (spec 9.2): pick the capability, pick the preset
 * (a card per product; the endpoint is never typed), then name it and fill the fields the
 * preset declares. A new upstream starts enabled but has no key, so it serves nothing until a
 * key is added; the panel then opens its drawer on "add credentials".
 */
export function ProviderFormDialog(props: ProviderFormDialogProps): ReactNode {
  const { t } = useI18n();
  const wizard = useWizard(props);
  const index = STEP_ORDER.indexOf(wizard.step);
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('capability.form.title')}
      description={t('capability.form.step', { current: index + 1, total: STEP_ORDER.length })}
      size="lg"
      busy={wizard.isSaving}
      error={wizard.failure}
      footer={<WizardFooter wizard={wizard} onClose={props.onClose} />}
    >
      <WizardBody wizard={wizard} props={props} />
    </Modal>
  );
}
