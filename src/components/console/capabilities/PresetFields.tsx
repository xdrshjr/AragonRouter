'use client';

import type { ReactNode } from 'react';
import { Field, Input } from '@/components/ui/Input';
import { Select, type SelectOption } from '@/components/ui/Select';
import type { ParamFieldDto, PresetDto } from '@/components/console/capability-types';
import {
  isParamVisible,
  type ParamProblem,
} from '@/components/console/capabilities/capability-state';
import {
  PARAM_COPY_KEYS,
  PARAM_PROBLEM_KEYS,
} from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

export interface PresetFieldsProps {
  preset: PresetDto;
  values: Readonly<Record<string, string>>;
  problems: Readonly<Record<string, ParamProblem>>;
  disabled: boolean;
  onChange: (name: string, value: string) => void;
}

/** The choice that unlocks the free-text fields ("custom"), read from the preset itself. */
function customChoicesOf(preset: PresetDto): ReadonlySet<string> {
  const choices = preset.params.flatMap((field) =>
    field.requiredWhen ? [field.requiredWhen.equals] : [],
  );
  return new Set(choices);
}

function optionsOf(
  field: ParamFieldDto,
  customChoices: ReadonlySet<string>,
  t: Translate,
): SelectOption[] {
  return (field.choices ?? []).map((choice) => ({
    value: choice,
    label: customChoices.has(choice) ? t('capability.param.customChoice') : choice,
  }));
}

interface ParamFieldProps {
  field: ParamFieldDto;
  preset: PresetDto;
  value: string;
  problem: ParamProblem | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
}

function ParamField(props: ParamFieldProps): ReactNode {
  const { field, preset, value, problem, disabled, onChange } = props;
  const { t } = useI18n();
  const copy = PARAM_COPY_KEYS[field.labelKey];
  const isMandatory = field.required || field.requiredWhen !== undefined;
  return (
    <Field
      label={copy ? t(copy.label) : field.labelKey}
      hint={copy ? t(copy.hint) : undefined}
      error={problem ? t(PARAM_PROBLEM_KEYS[problem]) : null}
      required={isMandatory}
    >
      {({ id, describedBy }) =>
        field.kind === 'choice' ? (
          <Select
            id={id}
            aria-describedby={describedBy}
            value={value}
            disabled={disabled}
            invalid={problem !== undefined}
            options={optionsOf(field, customChoicesOf(preset), t)}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
        ) : (
          <Input
            id={id}
            aria-describedby={describedBy}
            mono
            value={value}
            disabled={disabled}
            invalid={problem !== undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
        )
      }
    </Field>
  );
}

/**
 * The preset-declared fields of an upstream form (spec 5.6): whatever the preset lists is
 * what renders, so the TTS `resourceId` is a drop-down of its three resources and the video
 * preset offers its models plus a "custom" choice that reveals the custom-model fields. A
 * fixed form would need a code change for every new preset; this one does not.
 */
export function PresetFields({
  preset,
  values,
  problems,
  disabled,
  onChange,
}: PresetFieldsProps): ReactNode {
  const visible = preset.params.filter((field) => isParamVisible(field, preset.params, values));
  if (visible.length === 0) return null;
  return (
    <div className="space-y-3">
      {visible.map((field) => (
        <ParamField
          key={field.name}
          field={field}
          preset={preset}
          value={values[field.name] ?? ''}
          problem={problems[field.name]}
          disabled={disabled}
          onChange={(value) => {
            onChange(field.name, value);
          }}
        />
      ))}
    </div>
  );
}
