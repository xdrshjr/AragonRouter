'use client';

import { useId, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { ChoiceGroup, type ChoiceOption } from '@/components/console/media/ChoiceGroup';
import { PromptField } from '@/components/console/media/StudioLayout';
import { ReferenceInput } from '@/components/console/media/ReferenceInput';
import {
  VIDEO_MODE_HINT_KEYS,
  VIDEO_MODE_KEYS,
} from '@/components/console/media/media-copy';
import {
  findVideoModel,
  reconcileVideoForm,
  resolveVideoConstraints,
  type FormIssue,
  type ModeOption,
  type VideoConstraints,
  type VideoForm,
  type VideoIssues,
} from '@/components/console/media/studio-forms';
import type { VideoLimits } from '@/components/console/media/studio-limits';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

/** The sentence for one issue of the video form. */
export function videoIssueText(
  t: Translate,
  issue: FormIssue,
  limits: VideoLimits,
  constraints: VideoConstraints,
): string {
  switch (issue) {
    case 'promptTooLong':
      return t('media.issue.promptTooLong', { max: limits.promptMaxChars });
    case 'modeUnsupported':
      return t('media.issue.modeUnsupported');
    case 'firstFrameRequired':
      return t('media.issue.firstFrameRequired');
    case 'frameInvalid':
      return t('media.issue.frameInvalid');
    case 'referencesRequired':
      return t('media.issue.referencesRequired');
    case 'referencesTooMany':
      return t('media.issue.referencesTooMany', { max: constraints.maxReferences });
    default:
      return t('media.issue.promptRequired');
  }
}

interface FieldsProps {
  form: VideoForm;
  limits: VideoLimits;
  constraints: VideoConstraints;
  issues: VideoIssues;
  disabled: boolean;
  onChange: (next: VideoForm) => void;
}

function modeReason(t: Translate, option: ModeOption): string | null {
  if (option.reason === 'modelLacksMode') return t('media.video.modeBlockedModel');
  return option.reason === 'noReferenceImages' ? t('media.video.modeBlockedReferences') : null;
}

function ModeField({ form, limits, constraints, issues, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  const options: ChoiceOption<string>[] = constraints.modes.map((option) => ({
    value: option.mode,
    content: t(VIDEO_MODE_KEYS[option.mode]),
    description: t(VIDEO_MODE_HINT_KEYS[option.mode], { max: constraints.maxReferences }),
    disabled: !option.available,
    reason: modeReason(t, option),
  }));
  return (
    <div className="space-y-1">
      <ChoiceGroup
        label={t('media.video.modeLabel')}
        value={form.mode}
        options={options}
        onChange={(mode) =>
          onChange(reconcileVideoForm({ ...form, mode: mode as VideoForm['mode'] }, limits))
        }
        columnsClass="grid-cols-1"
      />
      {issues.mode ? (
        <p role="alert" className="text-xs text-danger">
          {videoIssueText(t, issues.mode, limits, constraints)}
        </p>
      ) : null}
    </div>
  );
}

function ModelAndDuration({ form, limits, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  const sliderId = useId();
  return (
    <>
      <Field label={t('media.video.modelLabel')}>
        {({ id }) => (
          <Select
            id={id}
            value={form.model}
            options={limits.models.map((model) => ({ value: model.id, label: model.label }))}
            onChange={(event) =>
              onChange(reconcileVideoForm({ ...form, model: event.target.value }, limits))
            }
          />
        )}
      </Field>
      <div className="space-y-1.5">
        <label htmlFor={sliderId} className="flex items-center justify-between text-xs font-medium">
          <span>{t('media.video.durationLabel')}</span>
          <span className="tabular text-muted">
            {t('media.video.durationValue', { seconds: form.duration })}
          </span>
        </label>
        <input
          id={sliderId}
          type="range"
          min={limits.durationMin}
          max={limits.durationMax}
          step={1}
          value={form.duration}
          onChange={(event) => onChange({ ...form, duration: Number(event.target.value) })}
          className="w-full accent-[var(--brand)]"
        />
      </div>
    </>
  );
}

function FormatFields({ form, limits, constraints, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  const resolutions = constraints.resolutions.map((value) => ({ value, content: value }));
  const ratios = limits.aspectRatios.map((value) => ({ value, content: value }));
  return (
    <>
      {resolutions.length > 0 ? (
        <ChoiceGroup
          label={t('media.video.resolutionLabel')}
          value={form.resolution}
          options={resolutions}
          onChange={(resolution) => onChange({ ...form, resolution })}
          columnsClass="grid-cols-3"
          compact
        />
      ) : null}
      {ratios.length > 0 ? (
        <div className="space-y-1">
          <ChoiceGroup
            label={t('media.video.aspectLabel')}
            value={form.aspectRatio}
            options={ratios}
            onChange={(aspectRatio) => onChange({ ...form, aspectRatio })}
            columnsClass="grid-cols-3"
            disabled={constraints.isAspectFollowingFrame}
            compact
          />
          {constraints.isAspectFollowingFrame ? (
            <p className="text-[11px] leading-4 text-muted">
              {t('media.video.aspectFollowsFrame')}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function FrameFields({
  form,
  limits,
  constraints,
  issues,
  disabled,
  onChange,
}: FieldsProps): ReactNode {
  const { t } = useI18n();
  const lastHint = constraints.canUseLastFrame
    ? t('media.video.lastFrameHint')
    : t('media.video.lastFrameBlocked');
  return (
    <>
      <ReferenceInput
        label={t('media.video.firstFrameLabel')}
        value={form.firstFrame}
        onChange={(firstFrame) => onChange({ ...form, firstFrame })}
        error={issues.firstFrame ? videoIssueText(t, issues.firstFrame, limits, constraints) : null}
        disabled={disabled}
      />
      <ReferenceInput
        label={t('media.video.lastFrameLabel')}
        hint={lastHint}
        value={form.lastFrame}
        onChange={(lastFrame) => onChange({ ...form, lastFrame })}
        error={issues.lastFrame ? videoIssueText(t, issues.lastFrame, limits, constraints) : null}
        disabled={disabled || !constraints.canUseLastFrame}
      />
    </>
  );
}

function ReferenceList({
  form,
  limits,
  constraints,
  issues,
  disabled,
  onChange,
}: FieldsProps): ReactNode {
  const { t } = useI18n();
  const count = form.references.length;
  const update = (references: string[]): void => onChange({ ...form, references });
  return (
    <div className="space-y-2">
      <p className="flex items-center justify-between text-xs font-medium text-text">
        {t('media.video.referencesLabel')}
        <span className="tabular font-normal text-muted">
          {t('media.video.referencesCount', { count, max: constraints.maxReferences })}
        </span>
      </p>
      {form.references.map((value, index) => (
        <div key={index} className="flex items-start gap-1.5">
          <div className="min-w-0 flex-1">
            <ReferenceInput
              label={t('media.video.referenceItem', { index: index + 1 })}
              value={value}
              onChange={(next) => update(form.references.map((v, i) => (i === index ? next : v)))}
              disabled={disabled}
            />
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="mt-6"
            disabled={disabled}
            aria-label={t('media.video.referenceRemove', { index: index + 1 })}
            onClick={() => update(form.references.filter((_, i) => i !== index))}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      ))}
      {issues.references ? (
        <p role="alert" className="text-xs text-danger">
          {videoIssueText(t, issues.references, limits, constraints)}
        </p>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        disabled={disabled || count >= constraints.maxReferences}
        onClick={() => update([...form.references, ''])}
        leftIcon={<Plus size={13} aria-hidden="true" />}
      >
        {t('media.video.referenceAdd')}
      </Button>
    </div>
  );
}

function OptionSwitches({ form, constraints, disabled, onChange }: FieldsProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2.5">
      <Switch
        checked={form.watermark}
        onCheckedChange={(watermark) => onChange({ ...form, watermark })}
        label={t('media.video.watermarkLabel')}
        description={t('media.video.watermarkLabel')}
        disabled={disabled}
      />
      {constraints.canFixCamera ? (
        <Switch
          checked={form.cameraFixed}
          onCheckedChange={(cameraFixed) => onChange({ ...form, cameraFixed })}
          label={t('media.video.cameraFixedLabel')}
          description={t('media.video.cameraFixedLabel')}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}

/**
 * Every field of the video form. What it offers is read off the model/profile table for the
 * selected model: a mode the model lacks is greyed with the reason printed on its card, the
 * resolutions are the model's own, and the last frame and the reference list follow its limits.
 */
export function VideoFormFields(props: Omit<FieldsProps, 'constraints'>): ReactNode {
  const { t } = useI18n();
  const { form, limits, issues, disabled, onChange } = props;
  const constraints = resolveVideoConstraints(findVideoModel(limits, form.model), form.mode);
  const full: FieldsProps = { ...props, constraints };
  return (
    <>
      <PromptField
        label={t('media.video.promptLabel')}
        value={form.prompt}
        onChange={(prompt) => onChange({ ...form, prompt })}
        max={limits.promptMaxChars}
        placeholder={t('media.video.promptPlaceholder')}
        error={issues.prompt ? videoIssueText(t, issues.prompt, limits, constraints) : null}
        disabled={disabled}
      />
      <ModelAndDuration {...full} />
      <ModeField {...full} />
      {form.mode === 'keyframe' ? <FrameFields {...full} /> : null}
      {form.mode === 'reference' ? <ReferenceList {...full} /> : null}
      <FormatFields {...full} />
      <OptionSwitches {...full} />
    </>
  );
}
