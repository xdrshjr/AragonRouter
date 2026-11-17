'use client';

import type { ReactNode } from 'react';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/components/ui/cn';
import type {
  KeyStrategyName,
  PresetDto,
} from '@/components/console/capability-types';
import {
  DRAFT_PROBLEM_KEYS,
  KEY_STRATEGY_KEYS,
} from '@/components/console/capabilities/capability-copy';
import { PresetFields } from '@/components/console/capabilities/PresetFields';
import type {
  DraftProblems,
  ProviderDraft,
} from '@/components/console/capabilities/provider-form';
import { useI18n } from '@/i18n/LocaleProvider';

/** One option of a radio-card list: a capability or a preset. */
export interface ChoiceItem {
  value: string;
  title: string;
  description?: string;
}

export interface ChoiceCardsProps {
  label: string;
  items: readonly ChoiceItem[];
  value: string | null;
  onChange: (value: string) => void;
}

/** A radio group drawn as cards: each is a button, the chosen one carries `aria-checked`. */
export function ChoiceCards({ label, items, value, onChange }: ChoiceCardsProps): ReactNode {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-2">
      {items.map((item) => {
        const isChosen = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={isChosen}
            onClick={() => {
              onChange(item.value);
            }}
            className={cn(
              'rounded-md border p-3 text-left transition-colors duration-150 ease-console',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
              'focus-visible:outline-brand',
              isChosen
                ? 'border-brand/60 bg-[color:var(--brand-soft)]'
                : 'border-border-strong bg-surface-2 hover:border-text-muted',
            )}
          >
            <span className="block text-sm font-medium text-text">{item.title}</span>
            {item.description ? (
              <span className="mt-0.5 block text-xs leading-5 text-muted">{item.description}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface DetailsStepProps {
  draft: ProviderDraft;
  preset: PresetDto;
  problems: DraftProblems;
  isBusy: boolean;
  onChange: (draft: ProviderDraft) => void;
}

const STRATEGIES: readonly KeyStrategyName[] = ['failover', 'round-robin', 'random'];

/** A numeric text field of the advanced section, with its hint and its problem. */
function NumberField({ labelKey, hintKey, value, error, isBusy, onChange }: {
  labelKey: 'capability.form.timeout' | 'capability.form.maxAttempts';
  hintKey: 'capability.form.timeoutHint' | 'capability.form.maxAttemptsHint';
  value: string;
  error: string | null;
  isBusy: boolean;
  onChange: (value: string) => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Field label={t(labelKey)} hint={t(hintKey)} error={error}>
      <Input
        inputMode="numeric"
        value={value}
        disabled={isBusy}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </Field>
  );
}

interface BaseUrlFieldProps {
  value: string;
  placeholder: string;
  error: string | null;
  isBusy: boolean;
  onChange: (value: string) => void;
}

/** The host override, with the SSRF explanation: private addresses are refused. */
function BaseUrlField(props: BaseUrlFieldProps): ReactNode {
  const { value, placeholder, error, isBusy, onChange } = props;
  const { t } = useI18n();
  return (
    <Field
      label={t('capability.form.baseUrl')}
      hint={t('capability.form.baseUrlHint')}
      error={error}
    >
      <Input
        mono
        value={value}
        placeholder={placeholder}
        disabled={isBusy}
        spellCheck={false}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </Field>
  );
}

interface StrategyFieldProps {
  value: KeyStrategyName;
  isBusy: boolean;
  onChange: (value: KeyStrategyName) => void;
}

/** How requests are spread over the upstream's keys. */
function StrategyField({ value, isBusy, onChange }: StrategyFieldProps): ReactNode {
  const { t } = useI18n();
  return (
    <Field label={t('capability.form.strategy')} hint={t('capability.form.strategyHint')}>
      <Select
        value={value}
        disabled={isBusy}
        options={STRATEGIES.map((strategy) => ({
          value: strategy,
          label: t(KEY_STRATEGY_KEYS[strategy]),
        }))}
        onChange={(event) => {
          onChange(event.target.value as KeyStrategyName);
        }}
      />
    </Field>
  );
}

/** Timeout, key strategy and attempts: the advanced settings, folded away by default. */
function AdvancedFields(props: DetailsStepProps): ReactNode {
  const { draft, preset, problems, isBusy, onChange } = props;
  const { t } = useI18n();
  const set = (patch: Partial<ProviderDraft>): void => {
    onChange({ ...draft, ...patch });
  };
  const error = (field: keyof DraftProblems['fields']): string | null => {
    const problem = problems.fields[field];
    return problem ? t(DRAFT_PROBLEM_KEYS[problem]) : null;
  };
  const hasProblem = Object.keys(problems.fields).some((field) => field !== 'name');
  return (
    <details open={hasProblem || undefined} className="rounded-md border border-border px-3 py-2">
      <summary className="cursor-pointer select-none text-xs font-medium text-text">
        {t('capability.form.advanced')}
      </summary>
      <div className="mt-3 space-y-3">
        <BaseUrlField
          value={draft.baseUrl}
          placeholder={preset.defaultBaseUrl}
          error={error('baseUrl')}
          isBusy={isBusy}
          onChange={(baseUrl) => {
            set({ baseUrl });
          }}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            labelKey="capability.form.timeout"
            hintKey="capability.form.timeoutHint"
            value={draft.timeoutSeconds}
            error={error('timeoutSeconds')}
            isBusy={isBusy}
            onChange={(timeoutSeconds) => {
              set({ timeoutSeconds });
            }}
          />
          <NumberField
            labelKey="capability.form.maxAttempts"
            hintKey="capability.form.maxAttemptsHint"
            value={draft.keyMaxAttempts}
            error={error('keyMaxAttempts')}
            isBusy={isBusy}
            onChange={(keyMaxAttempts) => {
              set({ keyMaxAttempts });
            }}
          />
        </div>
        <StrategyField
          value={draft.keyStrategy}
          isBusy={isBusy}
          onChange={(keyStrategy) => {
            set({ keyStrategy });
          }}
        />
      </div>
    </details>
  );
}

/**
 * The details of an upstream: a name, the preset-declared fields, the advanced settings and
 * whether it starts enabled. Shared by the "new upstream" dialog and the drawer's settings.
 */
export function ProviderDetailsFields(props: DetailsStepProps): ReactNode {
  const { draft, preset, problems, isBusy, onChange } = props;
  const { t } = useI18n();
  const nameProblem = problems.fields.name;
  return (
    <div className="space-y-3">
      <Field
        label={t('capability.form.name')}
        error={nameProblem ? t(DRAFT_PROBLEM_KEYS[nameProblem]) : null}
        required
      >
        <Input
          value={draft.name}
          disabled={isBusy}
          invalid={nameProblem !== undefined}
          onChange={(event) => {
            onChange({ ...draft, name: event.target.value });
          }}
        />
      </Field>
      <PresetFields
        preset={preset}
        values={draft.params}
        problems={problems.params}
        disabled={isBusy}
        onChange={(name, value) => {
          onChange({ ...draft, params: { ...draft.params, [name]: value } });
        }}
      />
      <AdvancedFields {...props} />
      <Switch
        checked={draft.isEnabled}
        disabled={isBusy}
        label={t('capability.form.enabled')}
        description={t('capability.form.enabled')}
        onCheckedChange={(isEnabled) => {
          onChange({ ...draft, isEnabled });
        }}
      />
      <p className="text-xs leading-5 text-muted">{t('capability.form.enabledHint')}</p>
    </div>
  );
}
