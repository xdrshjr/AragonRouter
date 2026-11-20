'use client';

import { useId, useState, type ReactNode } from 'react';
import { Field, Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type {
  FastModelOptions,
  FastTarget,
} from '@/components/console/intelligence/intelligence-types';
import { useI18n } from '@/i18n/LocaleProvider';

export interface FastModelPickerProps {
  value: FastTarget | null;
  options: FastModelOptions;
  onChange: (target: FastTarget | null) => void;
  disabled?: boolean;
}

type Mode = 'provider' | 'route';

/** What a half-filled picker holds: the mode, and the target once it is complete. */
function modeOf(value: FastTarget | null, options: FastModelOptions): Mode {
  if (value) return value.kind;
  return options.routes.some((route) => route.enabled) ? 'route' : 'provider';
}

/**
 * Pick a fast model: a route (failover included, recommended) or an upstream plus a model.
 *
 * The model box is free text backed by a `<datalist>` of the catalog the server knows, because
 * a brand-new model is usually not in the catalog yet. A route is chosen from the enabled ones
 * only. Incomplete input reports `null`, so a parent can tell "nothing chosen yet" apart from a
 * target it could save.
 */
export function FastModelPicker({ value, options, onChange, disabled = false }: FastModelPickerProps): ReactNode {
  const { t } = useI18n();
  const listId = useId();
  const [picked, setPicked] = useState<Mode>(() => modeOf(value, options));
  const mode: Mode = value ? value.kind : picked;
  const providers = options.providers.filter((item) => item.enabled);
  const routes = options.routes.filter((item) => item.enabled);
  const providerId = value?.kind === 'provider' ? value.providerId : '';
  const modelId = value?.kind === 'provider' ? value.modelId : '';
  const routeId = value?.kind === 'route' ? value.publicModelId : '';
  const known = providers.find((item) => item.id === providerId)?.models ?? [];

  function setMode(next: Mode): void {
    setPicked(next);
    if (value && value.kind !== next) onChange(null);
  }

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2" disabled={disabled}>
        <legend className="mb-1 text-xs font-medium text-text">{t('intelligence.fast.modeLabel')}</legend>
        <ModeRadio
          name={listId}
          checked={mode === 'route'}
          label={t('intelligence.fast.modeRoute')}
          onSelect={() => {
            setMode('route');
          }}
        />
        <ModeRadio
          name={listId}
          checked={mode === 'provider'}
          label={t('intelligence.fast.modeProvider')}
          onSelect={() => {
            setMode('provider');
          }}
        />
      </fieldset>

      {mode === 'route' ? (
        <Field label={t('intelligence.fast.route')} hint={routes.length === 0 ? t('intelligence.fast.noRoutes') : undefined}>
          <Select
            value={routeId}
            disabled={disabled || routes.length === 0}
            placeholder={t('intelligence.fast.pick')}
            options={routes.map((route) => ({ value: route.publicModelId, label: route.displayName }))}
            onChange={(event) => {
              const id = event.target.value;
              onChange(id ? { kind: 'route', publicModelId: id } : null);
            }}
          />
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('intelligence.fast.provider')}
            hint={providers.length === 0 ? t('intelligence.fast.noProviders') : undefined}
          >
            <Select
              value={providerId}
              disabled={disabled || providers.length === 0}
              placeholder={t('intelligence.fast.pick')}
              options={providers.map((provider) => ({ value: provider.id, label: provider.name }))}
              onChange={(event) => {
                const id = event.target.value;
                onChange(id ? { kind: 'provider', providerId: id, modelId } : null);
              }}
            />
          </Field>
          <Field label={t('intelligence.fast.model')} hint={t('intelligence.fast.modelHint')}>
            <Input
              list={listId}
              value={modelId}
              disabled={disabled || providerId === ''}
              placeholder={t('intelligence.fast.modelPlaceholder')}
              mono
              onChange={(event) => {
                onChange({ kind: 'provider', providerId, modelId: event.target.value });
              }}
            />
            <datalist id={listId}>
              {known.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
          </Field>
        </div>
      )}
    </div>
  );
}

interface ModeRadioProps {
  name: string;
  checked: boolean;
  label: string;
  onSelect: () => void;
}

function ModeRadio({ name, checked, label, onSelect }: ModeRadioProps): ReactNode {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm leading-6 text-text">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="mt-1.5 h-3.5 w-3.5 accent-[color:var(--brand)]"
      />
      <span>{label}</span>
    </label>
  );
}
