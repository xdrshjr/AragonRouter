'use client';

import { useState, type ReactNode } from 'react';
import { FastModelPicker } from '@/components/console/intelligence/FastModelPicker';
import { ProbePanel } from '@/components/console/intelligence/ProbePanel';
import {
  FEATURE_HINT_KEYS,
  FEATURE_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  AGENT_FEATURES,
  type AgentFeature,
  type FastModelOptions,
  type FastTarget,
  type ModelPolicyInput,
  type ModelRow,
  type Placement,
  type ProbeReport,
} from '@/components/console/intelligence/intelligence-types';
import {
  CONFIG_BOUNDS,
  clampNumber,
  isCompleteTarget,
} from '@/components/console/intelligence/intelligence-view';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { useI18n } from '@/i18n/LocaleProvider';

const FOCUS_MAX = 500;

export interface ModelPolicyDrawerProps {
  row: ModelRow | null;
  options: FastModelOptions | null;
  /** The global review cadence, shown as the value an empty box inherits. */
  inheritedEvery: number;
  hasFastModel: boolean;
  onClose: () => void;
  onSave: (input: ModelPolicyInput) => Promise<boolean>;
  onRestore: (modelId: string) => Promise<boolean>;
  /** The latest stored compatibility report of this model, if any. */
  probeReport: ProbeReport | null;
  onProbeReport: (report: ProbeReport) => void;
  /** Stores a placement at once (the probe's "apply" button); resolves to whether it saved. */
  onApplyPlacement: (modelId: string, placement: Placement) => Promise<boolean>;
}

/** The policy of one public model; remounted per model so the draft never leaks between rows. */
export function ModelPolicyDrawer(props: ModelPolicyDrawerProps): ReactNode {
  const { row } = props;
  return (
    <DrawerBody key={row?.modelId ?? 'none'} {...props} row={row} />
  );
}

export interface Draft {
  switches: Record<AgentFeature, boolean>;
  custom: boolean;
  target: FastTarget | null;
  every: string;
  focus: string;
  /** `null` follows the global placement. */
  placement: Placement | null;
  note: string;
}

function draftOf(row: ModelRow | null): Draft {
  return {
    switches: {
      reflection: row?.reflection ?? false,
      gene: row?.gene ?? false,
      memory: row?.memory ?? false,
    },
    custom: row?.fastOverride != null,
    target: row?.fastOverride ?? null,
    every: row?.reflectionEvery == null ? '' : String(row.reflectionEvery),
    focus: row?.focus ?? '',
    placement: row?.placement ?? null,
    note: row?.note ?? '',
  };
}

/** The PUT body of a draft: an inherited override and an empty cadence are explicit nulls. */
export function inputFromDraft(modelId: string, draft: Draft): ModelPolicyInput {
  const every = draft.every.trim();
  return {
    modelId,
    ...draft.switches,
    fastOverride: draft.custom && isCompleteTarget(draft.target) ? draft.target : null,
    reflectionEvery:
      every === '' ? null : clampNumber(every, CONFIG_BOUNDS.cadenceOverride, 1),
    focus: draft.focus.trim() === '' ? null : draft.focus.trim().slice(0, FOCUS_MAX),
    placement: draft.placement,
    note: draft.note.trim(),
  };
}

function DrawerBody({ row, options, inheritedEvery, hasFastModel, onClose, onSave, onRestore, ...probe }: ModelPolicyDrawerProps): ReactNode {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Draft>(() => draftOf(row));
  const [isBusy, setIsBusy] = useState(false);
  if (!row) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;

  const patch = (change: Partial<Draft>): void => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const incomplete = draft.custom && !isCompleteTarget(draft.target);

  async function run(action: () => Promise<boolean>): Promise<void> {
    setIsBusy(true);
    const done = await action();
    setIsBusy(false);
    if (done) onClose();
  }

  return (
    <Drawer
      open
      onClose={onClose}
      busy={isBusy}
      title={t('intelligence.drawer.title')}
      description={t('intelligence.drawer.description', { model: row.modelId })}
      footer={
        <>
          {row.explicit ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => {
                void run(() => onRestore(row.modelId));
              }}
            >
              {t('intelligence.drawer.restore')}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isBusy}>
            {t('intelligence.drawer.close')}
          </Button>
          <Button
            size="sm"
            disabled={incomplete}
            loading={isBusy}
            loadingLabel={t('intelligence.drawer.saving')}
            onClick={() => {
              void run(() => onSave(inputFromDraft(row.modelId, draft)));
            }}
          >
            {t('intelligence.drawer.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FeatureSection
          modelId={row.modelId}
          switches={draft.switches}
          showFastHint={draft.switches.reflection && !hasFastModel && !draft.custom}
          onChange={(switches) => {
            patch({ switches });
          }}
        />
        <section className="space-y-3">
          <h3 className="text-xs font-medium text-text">{t('intelligence.drawer.fastOverride')}</h3>
          <OverrideChoice
            custom={draft.custom}
            onChange={(custom) => {
              patch({ custom, target: custom ? draft.target : null });
            }}
          />
          {draft.custom && options ? (
            <FastModelPicker
              value={draft.target}
              options={options}
              onChange={(target) => {
                patch({ target });
              }}
            />
          ) : null}
        </section>
        <Field label={t('intelligence.drawer.cadence')} hint={t('intelligence.drawer.cadenceHint', { count: inheritedEvery })}>
          <Input
            type="number"
            inputMode="numeric"
            min={CONFIG_BOUNDS.cadenceOverride.min}
            max={CONFIG_BOUNDS.cadenceOverride.max}
            value={draft.every}
            onChange={(event) => {
              patch({ every: event.target.value });
            }}
            className="tabular"
          />
        </Field>
        <FocusField focus={draft.focus} onChange={(focus) => { patch({ focus }); }} />
        <PlacementField
          value={draft.placement}
          onChange={(placement) => {
            patch({ placement });
          }}
        />
        <ProbePanel
          modelId={row.modelId}
          report={probe.probeReport}
          onReport={probe.onProbeReport}
          onApply={async (placement) => {
            const saved = await probe.onApplyPlacement(row.modelId, placement);
            if (saved) patch({ placement });
            return saved;
          }}
        />
        <Field label={t('intelligence.drawer.note')} hint={t('intelligence.drawer.noteHint')}>
          <Input
            value={draft.note}
            maxLength={200}
            onChange={(event) => {
              patch({ note: event.target.value });
            }}
          />
        </Field>
        <p className="text-xs leading-5 text-muted">{t('intelligence.drawer.restoreHint')}</p>
      </div>
    </Drawer>
  );
}

function FeatureSection({
  modelId,
  switches,
  showFastHint,
  onChange,
}: {
  modelId: string;
  switches: Record<AgentFeature, boolean>;
  showFastHint: boolean;
  onChange: (next: Record<AgentFeature, boolean>) => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-medium text-text">{t('intelligence.drawer.features')}</h3>
      {AGENT_FEATURES.map((feature) => (
        <Switch
          key={feature}
          label={t('intelligence.models.switchAria', { model: modelId, feature: t(FEATURE_KEYS[feature]) })}
          checked={switches[feature]}
          onCheckedChange={(value) => {
            onChange({ ...switches, [feature]: value });
          }}
          description={
            <span>
              <span className="block text-sm text-text">{t(FEATURE_KEYS[feature])}</span>
              <span className="block text-xs text-muted">{t(FEATURE_HINT_KEYS[feature])}</span>
            </span>
          }
        />
      ))}
      {showFastHint ? (
        <p className="text-xs leading-5 text-warning">{t('intelligence.models.noFastHint')}</p>
      ) : null}
    </section>
  );
}

function OverrideChoice({ custom, onChange }: { custom: boolean; onChange: (custom: boolean) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer items-start gap-2 text-sm leading-6 text-text">
        <input
          type="radio"
          name="fast-override"
          checked={!custom}
          onChange={() => {
            onChange(false);
          }}
          className="mt-1.5 h-3.5 w-3.5 accent-[color:var(--brand)]"
        />
        <span>{t('intelligence.drawer.fastInherit')}</span>
      </label>
      <label className="flex cursor-pointer items-start gap-2 text-sm leading-6 text-text">
        <input
          type="radio"
          name="fast-override"
          checked={custom}
          onChange={() => {
            onChange(true);
          }}
          className="mt-1.5 h-3.5 w-3.5 accent-[color:var(--brand)]"
        />
        <span>{t('intelligence.drawer.fastCustom')}</span>
      </label>
    </div>
  );
}

function PlacementField({
  value,
  onChange,
}: {
  value: Placement | null;
  onChange: (value: Placement | null) => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <Field label={t('intelligence.drawer.placement')} hint={t('intelligence.drawer.placementHint')}>
      {({ id, describedBy }) => (
        <Select
          id={id}
          aria-describedby={describedBy}
          value={value ?? 'inherit'}
          options={[
            { value: 'inherit', label: t('intelligence.placement.inherit') },
            { value: 'tail', label: t('intelligence.placement.tail') },
            { value: 'system', label: t('intelligence.placement.system') },
          ]}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next === 'tail' || next === 'system' ? next : null);
          }}
        />
      )}
    </Field>
  );
}

function FocusField({ focus, onChange }: { focus: string; onChange: (value: string) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <Field label={t('intelligence.drawer.focus')} hint={t('intelligence.drawer.focusHint')}>
      {({ id, describedBy }) => (
        <>
          <Textarea
            id={id}
            aria-describedby={describedBy}
            rows={3}
            value={focus}
            maxLength={FOCUS_MAX}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          />
          {focus.trim() ? (
            <p className="mt-1.5 break-words rounded-md border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-muted">
              {t('intelligence.drawer.focusPreview', { focus: focus.trim() })}
            </p>
          ) : null}
        </>
      )}
    </Field>
  );
}
