'use client';

import { useMemo, type ReactNode } from 'react';
import { Field } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { ChoiceGroup, type ChoiceOption } from '@/components/console/media/ChoiceGroup';
import { ReferenceInput } from '@/components/console/media/ReferenceInput';
import { PromptField } from '@/components/console/media/StudioLayout';
import {
  clampImageCount,
  type FormIssue,
  type ImageForm,
  type ImageIssues,
} from '@/components/console/media/studio-forms';
import type { ImageLimits } from '@/components/console/media/studio-limits';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

/** The sentence for one form issue of the image form. */
export function imageIssueText(t: Translate, issue: FormIssue, limits: ImageLimits): string {
  if (issue === 'promptTooLong') {
    return t('media.issue.promptTooLong', { max: limits.promptMaxChars });
  }
  if (issue === 'referenceInvalid') return t('media.issue.referenceInvalid');
  return t('media.issue.promptRequired');
}

/** Width and height of a `1024x1024` size, or `null` for anything else. */
export function parseSize(size: string): { width: number; height: number } | null {
  const match = /^(\d{2,5})x(\d{2,5})$/.exec(size);
  if (match === null) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

/** A size as a card: a little rectangle in the picture's proportion, and its numbers. */
function SizeCard({ size }: { size: string }): ReactNode {
  const dimensions = parseSize(size);
  if (dimensions === null) return size;
  const scale = 22 / Math.max(dimensions.width, dimensions.height);
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
        <span
          className="block rounded-[2px] border-2 border-current"
          style={{ width: dimensions.width * scale, height: dimensions.height * scale }}
        />
      </span>
      <span className="tabular text-xs">{`${dimensions.width} x ${dimensions.height}`}</span>
    </span>
  );
}

interface ImageFormFieldsProps {
  form: ImageForm;
  limits: ImageLimits;
  issues: ImageIssues;
  disabled: boolean;
  onChange: (next: ImageForm) => void;
}

function SizeField({ form, limits, onChange }: ImageFormFieldsProps): ReactNode {
  const { t } = useI18n();
  const options = useMemo<ChoiceOption<string>[]>(
    () => limits.sizes.map((size) => ({ value: size, content: <SizeCard size={size} /> })),
    [limits.sizes],
  );
  if (options.length === 0) return null;
  return (
    <ChoiceGroup
      label={t('media.image.sizeLabel')}
      value={form.size}
      options={options}
      onChange={(size) => onChange({ ...form, size })}
      columnsClass="grid-cols-2"
    />
  );
}

function CountField({ form, limits, onChange }: ImageFormFieldsProps): ReactNode {
  const { t } = useI18n();
  const options = Array.from({ length: limits.maxCount }, (_, index) => ({
    value: String(index + 1),
    content: String(index + 1),
  }));
  return (
    <div className="space-y-1">
      <ChoiceGroup
        label={t('media.image.countLabel')}
        value={String(clampImageCount(form.count, limits))}
        options={options}
        onChange={(count) => onChange({ ...form, count: Number(count) })}
        columnsClass="grid-cols-4"
        compact
      />
      <p className="text-[11px] leading-4 text-muted">{t('media.image.countHint')}</p>
    </div>
  );
}

/** Prompt, size cards, count, watermark and the optional reference of the image form. */
export function ImageFormFields(props: ImageFormFieldsProps): ReactNode {
  const { t } = useI18n();
  const { form, limits, issues, disabled, onChange } = props;
  return (
    <>
      <PromptField
        label={t('media.image.promptLabel')}
        value={form.prompt}
        onChange={(prompt) => onChange({ ...form, prompt })}
        max={limits.promptMaxChars}
        placeholder={t('media.image.promptPlaceholder')}
        error={issues.prompt ? imageIssueText(t, issues.prompt, limits) : null}
        disabled={disabled}
      />
      <SizeField {...props} />
      <CountField {...props} />
      <Field label={t('media.image.watermarkLabel')}>
        {({ id }) => (
          <Switch
            id={id}
            checked={form.watermark}
            onCheckedChange={(watermark) => onChange({ ...form, watermark })}
            label={t('media.image.watermarkLabel')}
            disabled={disabled}
          />
        )}
      </Field>
      {limits.maxReferenceImages > 0 ? (
        <ReferenceInput
          label={t('media.image.referenceLabel')}
          hint={t('media.image.referenceHint')}
          value={form.referenceImage}
          onChange={(referenceImage) => onChange({ ...form, referenceImage })}
          error={issues.referenceImage ? t('media.issue.referenceInvalid') : null}
          disabled={disabled}
        />
      ) : null}
    </>
  );
}
