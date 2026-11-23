'use client';

import { useId, type ReactNode } from 'react';
import { CapabilityNotice } from '@/components/console/intelligence/capability/CapabilityNotice';
import {
  ORIGIN_ANCHOR,
  ORIGIN_PROBLEM_KEYS,
  SETTINGS_ANCHOR,
  WARNING_KEYS,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  CAPABILITY_BOUNDS,
  CAPABILITY_IDS,
  type CapabilityId,
  type CapabilitySettings,
  type CapabilitySnapshot,
} from '@/components/console/intelligence/capability/capability-types';
import {
  originProblem,
  withExcluded,
} from '@/components/console/intelligence/capability/capability-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { CAPABILITY_NAME_KEYS } from '@/components/console/media/media-copy';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Input } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface SectionProps {
  draft: CapabilitySettings;
  change: (next: Partial<CapabilitySettings>) => void;
}

interface SwitchRowProps {
  label: string;
  hint?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Muted trailing text (a hint with a link) shown under the description. */
  extra?: ReactNode;
}

/** A switch whose visible label names it and whose hint describes it (`aria-describedby`). */
export function SwitchRow(props: SwitchRowProps): ReactNode {
  const { label, hint, checked, onChange, disabled = false, extra } = props;
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1">
      <Switch
        id={id}
        label={label}
        description={label}
        describedBy={hintId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="min-h-10"
      />
      {hint ? (
        <p id={hintId} className="pl-[46px] text-xs leading-5 text-muted">
          {hint}
        </p>
      ) : null}
      {extra ? <div className="pl-[46px] text-xs leading-5 text-muted">{extra}</div> : null}
    </div>
  );
}

export function MasterSection({ draft, change }: SectionProps): ReactNode {
  const { t } = useI18n();
  return (
    <div id={SETTINGS_ANCHOR}>
      <SwitchRow
        label={t('intelligence.capability.masterLabel')}
        hint={t('intelligence.capability.estimate')}
        checked={draft.enabled}
        onChange={(enabled) => {
          change({ enabled });
        }}
      />
    </div>
  );
}

export interface SourcesSectionProps extends SectionProps {
  warnings: CapabilitySnapshot['warnings'];
  onGoToFastModel: () => void;
}

export function SourcesSection(props: SourcesSectionProps): ReactNode {
  const { draft, change, warnings, onGoToFastModel } = props;
  const { t } = useI18n();
  const setSource = (name: keyof CapabilitySettings['sources'], value: boolean): void => {
    change({ sources: { ...draft.sources, [name]: value } });
  };
  return (
    <fieldset className="space-y-1">
      <legend className="label-caps mb-1">{t('intelligence.capability.sourcesTitle')}</legend>
      <SwitchRow
        label={t('intelligence.capability.sourceLexicon')}
        hint={t('intelligence.capability.sourceLexiconHint')}
        checked={draft.sources.lexicon}
        onChange={(value) => {
          setSource('lexicon', value);
        }}
      />
      <SwitchRow
        label={t('intelligence.capability.sourceReflection')}
        hint={t('intelligence.capability.sourceReflectionHint')}
        checked={draft.sources.reflection}
        onChange={(value) => {
          setSource('reflection', value);
        }}
        extra={
          warnings.includes('no_fast_model') ? (
            <span data-capability-hint="no_fast_model">
              {t(WARNING_KEYS.no_fast_model)}{' '}
              <Button size="sm" variant="link" className="min-h-10" onClick={onGoToFastModel}>
                {t('intelligence.capability.noFastModelLink')}
              </Button>
            </span>
          ) : null
        }
      />
      <SwitchRow
        label={t('intelligence.capability.sourceGap')}
        hint={t('intelligence.capability.sourceGapHint')}
        checked={draft.sources.gap}
        onChange={(value) => {
          setSource('gap', value);
        }}
      />
    </fieldset>
  );
}

export function PassSection({ draft, change }: SectionProps): ReactNode {
  const { t } = useI18n();
  const range = t('intelligence.advanced.rangeHint', CAPABILITY_BOUNDS.ttlSec);
  return (
    <div className="space-y-2">
      <SwitchRow
        label={t('intelligence.capability.passLabel')}
        hint={t('intelligence.capability.passHint')}
        checked={draft.pass.enabled}
        onChange={(enabled) => {
          change({ pass: { ...draft.pass, enabled } });
        }}
      />
      <div className="max-w-xs pl-[46px]">
        <NumberField
          label={t('intelligence.capability.passTtl')}
          hint={`${t('intelligence.capability.passTtlHint')} ${range}`}
          value={draft.pass.ttlSec}
          bounds={CAPABILITY_BOUNDS.ttlSec}
          disabled={!draft.pass.enabled}
          onChange={(ttlSec) => {
            change({ pass: { ...draft.pass, ttlSec } });
          }}
        />
      </div>
    </div>
  );
}

export interface OriginSectionProps extends SectionProps {
  detectedOrigin: string | null | undefined;
  warnings: CapabilitySnapshot['warnings'];
}

export function OriginSection(props: OriginSectionProps): ReactNode {
  const { draft, change, detectedOrigin, warnings } = props;
  const { t } = useI18n();
  const problem = originProblem(draft.publicOrigin);
  return (
    <div id={ORIGIN_ANCHOR} className="space-y-2">
      <Field
        label={t('intelligence.capability.originLabel')}
        hint={t('intelligence.capability.originHint')}
        error={problem === null ? null : t(ORIGIN_PROBLEM_KEYS[problem])}
      >
        <Input
          mono
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://router.example.com"
          value={draft.publicOrigin}
          invalid={problem !== null}
          onChange={(event) => {
            change({ publicOrigin: event.target.value });
          }}
        />
      </Field>
      {detectedOrigin !== undefined ? (
        <p className="text-xs leading-5 text-muted" data-capability-detected="true">
          {detectedOrigin === null
            ? t('intelligence.capability.detectedNone')
            : t('intelligence.capability.detected', { origin: detectedOrigin })}
        </p>
      ) : null}
      {warnings.includes('origin_http') ? (
        <CapabilityNotice tone="warning" code="origin_http">
          {t(WARNING_KEYS.origin_http)}
        </CapabilityNotice>
      ) : null}
      {warnings.includes('origin_loopback') ? (
        <CapabilityNotice tone="warning" code="origin_loopback">
          {t(WARNING_KEYS.origin_loopback)}
        </CapabilityNotice>
      ) : null}
    </div>
  );
}

export function ExcludeSection({ draft, change }: SectionProps): ReactNode {
  const { t } = useI18n();
  const hintId = useId();
  return (
    <fieldset className="space-y-1" aria-describedby={hintId}>
      <legend className="label-caps mb-1">{t('intelligence.capability.excludeTitle')}</legend>
      <p id={hintId} className="text-xs leading-5 text-muted">
        {t('intelligence.capability.excludeHint')}
      </p>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {CAPABILITY_IDS.map((id) => (
          <ExcludeRow key={id} id={id} draft={draft} change={change} />
        ))}
      </div>
    </fieldset>
  );
}

function ExcludeRow({ id, draft, change }: SectionProps & { id: CapabilityId }): ReactNode {
  const { t } = useI18n();
  const inputId = useId();
  const name = t(CAPABILITY_NAME_KEYS[id]);
  return (
    <label
      htmlFor={inputId}
      className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-text"
    >
      <Checkbox
        id={inputId}
        label={name}
        checked={draft.exclude.includes(id)}
        onCheckedChange={(checked) => {
          change({ exclude: withExcluded(draft.exclude, id, checked, CAPABILITY_IDS) });
        }}
      />
      <span>{name}</span>
      <span className="mono text-[11px] text-muted">{id}</span>
    </label>
  );
}

type NumberKey = 'budgetUnits' | 'maxCards' | 'stickyTurns' | 'compactWithinSec';

const NUMBER_FIELDS: readonly { key: NumberKey; label: MessageKey; hint: MessageKey }[] = [
  {
    key: 'budgetUnits',
    label: 'intelligence.capability.budgetLabel',
    hint: 'intelligence.capability.budgetHint',
  },
  {
    key: 'maxCards',
    label: 'intelligence.capability.maxCardsLabel',
    hint: 'intelligence.capability.maxCardsHint',
  },
  {
    key: 'stickyTurns',
    label: 'intelligence.capability.stickyLabel',
    hint: 'intelligence.capability.stickyHint',
  },
  {
    key: 'compactWithinSec',
    label: 'intelligence.capability.compactLabel',
    hint: 'intelligence.capability.compactHint',
  },
];

export const SUMMARY_CLASS =
  'flex min-h-10 cursor-pointer select-none items-center text-sm font-medium text-text ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand';

export function AdvancedSection({ draft, change }: SectionProps): ReactNode {
  const { t } = useI18n();
  return (
    <details className="rounded-md border border-border px-3 py-2">
      <summary className={SUMMARY_CLASS}>{t('intelligence.capability.advancedTitle')}</summary>
      <div className="mt-3 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {NUMBER_FIELDS.map(({ key, label, hint }) => (
            <NumberField
              key={key}
              label={t(label)}
              hint={`${t(hint)} ${t('intelligence.advanced.rangeHint', CAPABILITY_BOUNDS[key])}`}
              value={draft[key]}
              bounds={CAPABILITY_BOUNDS[key]}
              onChange={(value) => {
                change({ [key]: value });
              }}
            />
          ))}
        </div>
        <SwitchRow
          label={t('intelligence.capability.pointerLabel')}
          hint={t('intelligence.capability.pointerHint')}
          checked={draft.studioPointer}
          onChange={(studioPointer) => {
            change({ studioPointer });
          }}
        />
      </div>
    </details>
  );
}
