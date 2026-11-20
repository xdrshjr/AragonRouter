'use client';

import { useState, type ReactNode } from 'react';
import { GuidanceModelPicker } from '@/components/console/intelligence/GuidanceModelPicker';
import {
  GUIDANCE_FIELD_KEYS,
  TIER_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  GUIDANCE_LIMITS,
  GUIDANCE_TIERS,
  type GuidanceInput,
  type GuidanceItem,
} from '@/components/console/intelligence/guidance-types';
import {
  draftOfItem,
  entryUnits,
  inputOfDraft,
  isDraftComplete,
  neverDelivered,
  toggleValue,
  type FieldError,
  type GuidanceDraft,
} from '@/components/console/intelligence/guidance-view';
import type { SaveOutcome } from '@/components/console/intelligence/use-guidance';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Drawer } from '@/components/ui/Drawer';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

export interface GuidanceDrawerProps {
  /** The entry being edited; `null` with `open` starts a new one. */
  item: GuidanceItem | null;
  open: boolean;
  modelIds: readonly string[];
  /** The current guidance sub-budget, for the unit counter. */
  budgetUnits: number;
  onClose: () => void;
  onSave: (id: string | null, input: GuidanceInput) => Promise<SaveOutcome>;
  onDelete: (id: string) => Promise<boolean>;
}

/** A drawer per entry: remounted on every open so a draft never leaks between entries. */
export function GuidanceDrawer(props: GuidanceDrawerProps): ReactNode {
  if (!props.open) return null;
  return <DrawerBody key={props.item?.id ?? 'new'} {...props} />;
}

/** The inline line a refused write gets: names the field, never the text. */
export function describeFieldError(t: Translate, error: FieldError): string | null {
  if (error.kind === 'other') return null;
  const key = error.field ? GUIDANCE_FIELD_KEYS[error.field] : undefined;
  const field = key ? t(key) : t('intelligence.guidance.fieldOther');
  return error.kind === 'secret'
    ? t('intelligence.guidance.errorSecret', { field })
    : t('intelligence.guidance.errorField', { field });
}

/** The character and unit counters of the body: red once the entry could never be delivered. */
export interface GuidanceCountersProps {
  draft: GuidanceDraft;
  budgetUnits: number;
}

export function GuidanceCounters({ draft, budgetUnits }: GuidanceCountersProps): ReactNode {
  const { t } = useI18n();
  const units = entryUnits(draft.title, draft.body);
  const over = neverDelivered(units, budgetUnits);
  const chars = draft.body.trim().length;
  return (
    <div className="space-y-1 text-[11px]">
      <div className="flex flex-wrap justify-between gap-2 tabular">
        <span
          data-counter="chars"
          className={cn(chars > GUIDANCE_LIMITS.bodyMax ? 'text-danger' : 'text-muted')}
        >
          {t('intelligence.guidance.chars', { count: chars, max: GUIDANCE_LIMITS.bodyMax })}
        </span>
        <span data-counter="units" className={cn(over ? 'text-danger' : 'text-muted')}>
          {t('intelligence.guidance.unitsCounter', { units, budget: budgetUnits })}
        </span>
      </div>
      {over ? (
        <p role="alert" className="text-danger">
          {t('intelligence.guidance.neverNote')}
        </p>
      ) : null}
    </div>
  );
}

interface TierFieldProps {
  value: GuidanceDraft['tiers'];
  onChange: (value: GuidanceDraft['tiers']) => void;
}

function TierField({ value, onChange }: TierFieldProps): ReactNode {
  const { t } = useI18n();
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-text">{t('intelligence.guidance.tiersLabel')}</legend>
      <div className="flex flex-wrap gap-4">
        {GUIDANCE_TIERS.map((tier) => (
          <label key={tier} className="flex items-center gap-2 text-sm text-text">
            <Checkbox
              label={t(TIER_KEYS[tier])}
              checked={value.includes(tier)}
              onCheckedChange={() => {
                onChange(toggleValue(value, tier));
              }}
            />
            {t(TIER_KEYS[tier])}
          </label>
        ))}
      </div>
      <p className="text-xs leading-5 text-muted">{t('intelligence.guidance.tiersHint')}</p>
    </fieldset>
  );
}

function DrawerBody(props: GuidanceDrawerProps): ReactNode {
  const { item, modelIds, budgetUnits, onClose, onSave, onDelete } = props;
  const { t } = useI18n();
  const [draft, setDraft] = useState<GuidanceDraft>(() => draftOfItem(item));
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<FieldError | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const patch = (change: Partial<GuidanceDraft>): void => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const inline = error ? describeFieldError(t, error) : null;

  async function save(): Promise<void> {
    setIsBusy(true);
    setError(null);
    const outcome = await onSave(item?.id ?? null, inputOfDraft(draft));
    setIsBusy(false);
    if (outcome.ok) onClose();
    else setError(outcome.error);
  }

  async function remove(): Promise<void> {
    if (!item) return;
    setIsBusy(true);
    const done = await onDelete(item.id);
    setIsBusy(false);
    setConfirmDelete(false);
    if (done) onClose();
  }

  return (
    <Drawer
      open
      onClose={onClose}
      busy={isBusy}
      className="sm:w-[32rem]"
      title={item ? t('intelligence.guidance.editTitle') : t('intelligence.guidance.createTitle')}
      description={t('intelligence.guidance.drawerDescription')}
      footer={
        <>
          {item ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => {
                setConfirmDelete(true);
              }}
            >
              {t('intelligence.guidance.delete')}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" disabled={isBusy} onClick={onClose}>
            {t('intelligence.guidance.close')}
          </Button>
          <Button
            size="sm"
            disabled={!isDraftComplete(draft)}
            loading={isBusy}
            loadingLabel={t('intelligence.guidance.saving')}
            onClick={() => {
              void save();
            }}
          >
            {t('intelligence.guidance.saveEntry')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p role="note" className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-xs leading-5 text-warning">
          {t('intelligence.guidance.visibility')}
        </p>
        {inline ? (
          <p role="alert" className="rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 text-xs leading-5 text-[color:var(--danger-text)]">
            {inline}
          </p>
        ) : null}
        <Field label={t('intelligence.guidance.titleLabel')} required>
          <Input
            value={draft.title}
            maxLength={GUIDANCE_LIMITS.titleMax}
            invalid={error?.field === 'title'}
            onChange={(event) => { patch({ title: event.target.value }); }}
          />
        </Field>
        <div className="space-y-1.5">
          <Field label={t('intelligence.guidance.bodyLabel')} required>
            <Textarea
              rows={7}
              value={draft.body}
              invalid={error?.field === 'body'}
              onChange={(event) => { patch({ body: event.target.value }); }}
            />
          </Field>
          <GuidanceCounters draft={draft} budgetUnits={budgetUnits} />
        </div>
        <Field label={t('intelligence.guidance.tagsLabel')} hint={t('intelligence.guidance.tagsHint')}>
          <Input
            value={draft.tagsText}
            invalid={error?.field === 'tags'}
            onChange={(event) => { patch({ tagsText: event.target.value }); }}
          />
        </Field>
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-text">{t('intelligence.guidance.modelsLabel')}</h3>
          <p className="text-xs leading-5 text-muted">{t('intelligence.guidance.modelsHint')}</p>
          <GuidanceModelPicker
            ids={modelIds}
            value={draft.models}
            onChange={(models) => {
              patch({ models });
            }}
          />
        </section>
        <TierField value={draft.tiers} onChange={(tiers) => { patch({ tiers }); }} />
        <Switch
          label={t('intelligence.guidance.alwaysLabel')}
          checked={draft.always}
          onCheckedChange={(always) => { patch({ always }); }}
          description={
            <span>
              <span className="block text-sm text-text">{t('intelligence.guidance.alwaysLabel')}</span>
              <span className="block text-xs text-muted">{t('intelligence.guidance.alwaysHint')}</span>
            </span>
          }
        />
        <Switch
          label={t('intelligence.guidance.enabledField')}
          description={t('intelligence.guidance.enabledField')}
          checked={draft.enabled}
          onCheckedChange={(enabled) => { patch({ enabled }); }}
        />
      </div>
      <ConfirmDialog
        open={confirmDelete}
        destructive
        busy={isBusy}
        title={t('intelligence.guidance.deleteTitle')}
        description={t('intelligence.guidance.deleteBody')}
        confirmLabel={t('intelligence.guidance.deleteConfirm')}
        onConfirm={() => { void remove(); }}
        onCancel={() => { setConfirmDelete(false); }}
      />
    </Drawer>
  );
}
