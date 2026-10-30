'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import {
  COOLDOWN_NOTE,
  MAX_ATTEMPTS_HINT,
  STRATEGY_DESCRIPTIONS,
  STRATEGY_LABELS,
} from '@/components/console/credential-copy';
import { validateKeyMaxAttempts } from '@/components/console/validation';
import {
  DEFAULT_KEY_MAX_ATTEMPTS,
  DEFAULT_KEY_STRATEGY,
  KEY_MAX_ATTEMPTS_MAX,
  KEY_MAX_ATTEMPTS_MIN,
  KEY_STRATEGIES,
  type KeyStrategy,
  type ProviderPublic,
} from '@/components/console/types';

const STRATEGY_OPTIONS = KEY_STRATEGIES.map((value) => ({
  value,
  label: STRATEGY_LABELS[value],
}));

const NUMBER_INPUT_CLASS =
  'tabular h-9 w-16 rounded-md border border-border-strong bg-surface-2 px-2 text-center ' +
  'text-sm text-text focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 ' +
  'aria-[invalid=true]:border-danger disabled:opacity-60';

export interface PoolSettings {
  keyStrategy: KeyStrategy;
  keyMaxAttempts: number;
}

export interface PoolSettingsCardProps {
  provider: Pick<ProviderPublic, 'keyStrategy' | 'keyMaxAttempts'>;
  saving: boolean;
  error: string | null;
  onSave: (settings: PoolSettings) => void;
}

interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  invalid: boolean;
  describedBy: string | undefined;
  inputId: string;
  disabled: boolean;
}

function Stepper(props: StepperProps): ReactNode {
  const { value, onChange, invalid, describedBy, inputId, disabled } = props;
  const step = (delta: number): void => {
    const base = Number.isFinite(value) ? value : KEY_MAX_ATTEMPTS_MIN;
    onChange(Math.min(KEY_MAX_ATTEMPTS_MAX, Math.max(KEY_MAX_ATTEMPTS_MIN, base + delta)));
  };
  return (
    <div className="flex items-center gap-1.5">
      <Button
        size="icon"
        variant="secondary"
        aria-label="Fewer keys per request"
        disabled={disabled || value <= KEY_MAX_ATTEMPTS_MIN}
        onClick={() => {
          step(-1);
        }}
      >
        <Minus size={14} aria-hidden="true" />
      </Button>
      <input
        id={inputId}
        type="number"
        inputMode="numeric"
        min={KEY_MAX_ATTEMPTS_MIN}
        max={KEY_MAX_ATTEMPTS_MAX}
        value={Number.isNaN(value) ? '' : value}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.valueAsNumber);
        }}
        className={NUMBER_INPUT_CLASS}
      />
      <Button
        size="icon"
        variant="secondary"
        aria-label="More keys per request"
        disabled={disabled || value >= KEY_MAX_ATTEMPTS_MAX}
        onClick={() => {
          step(1);
        }}
      >
        <Plus size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}

interface RotationFieldsProps {
  strategy: KeyStrategy;
  attempts: number;
  attemptsError: string | null;
  disabled: boolean;
  onStrategyChange: (value: KeyStrategy) => void;
  onAttemptsChange: (value: number) => void;
}

/** The two inputs of the card: rotation strategy and the per-request key budget. */
function RotationFields(props: RotationFieldsProps): ReactNode {
  const { strategy, attempts, attemptsError, disabled } = props;
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      <Field label="Rotation" hint={STRATEGY_DESCRIPTIONS[strategy]}>
        {({ id, describedBy }) => (
          <Select
            id={id}
            options={STRATEGY_OPTIONS}
            value={strategy}
            aria-describedby={describedBy}
            disabled={disabled}
            onChange={(event) => {
              props.onStrategyChange(event.target.value as KeyStrategy);
            }}
          />
        )}
      </Field>
      <Field label="Max keys per request" error={attemptsError} hint={MAX_ATTEMPTS_HINT}>
        {({ id, describedBy }) => (
          <Stepper
            inputId={id}
            value={attempts}
            onChange={props.onAttemptsChange}
            invalid={attemptsError !== null}
            describedBy={describedBy}
            disabled={disabled}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * Rotation settings of one provider: how the next key is chosen and how many different
 * keys a single request may try. Edits stay local until Save, which is disabled while
 * nothing differs from what the gateway holds.
 */
export function PoolSettingsCard({
  provider,
  saving,
  error,
  onSave,
}: PoolSettingsCardProps): ReactNode {
  const savedStrategy = provider.keyStrategy ?? DEFAULT_KEY_STRATEGY;
  const savedAttempts = provider.keyMaxAttempts ?? DEFAULT_KEY_MAX_ATTEMPTS;
  const [strategy, setStrategy] = useState<KeyStrategy>(savedStrategy);
  const [attempts, setAttempts] = useState<number>(savedAttempts);

  // A refreshed provider is the authority again once a save has gone through.
  useEffect(() => {
    setStrategy(savedStrategy);
    setAttempts(savedAttempts);
  }, [savedStrategy, savedAttempts]);

  const attemptsError = validateKeyMaxAttempts(attempts);
  const dirty = strategy !== savedStrategy || attempts !== savedAttempts;

  return (
    <Card>
      <CardTitle eyebrow="Pool settings" description={COOLDOWN_NOTE}>
        Rotation
      </CardTitle>
      <RotationFields
        strategy={strategy}
        attempts={attempts}
        attemptsError={attemptsError}
        disabled={saving}
        onStrategyChange={setStrategy}
        onAttemptsChange={setAttempts}
      />
      {error ? (
        <p role="alert" className="mt-3 text-xs leading-5 text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end">
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty || attemptsError !== null}
          loading={saving}
          loadingLabel="Saving"
          onClick={() => {
            onSave({ keyStrategy: strategy, keyMaxAttempts: attempts });
          }}
        >
          Save settings
        </Button>
      </div>
    </Card>
  );
}
