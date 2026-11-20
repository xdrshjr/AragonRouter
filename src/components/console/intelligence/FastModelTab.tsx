'use client';

import { useState, type ReactNode } from 'react';
import { getFastModelOptions } from '@/components/console/api';
import { BreakerBadge } from '@/components/console/intelligence/BreakerBadge';
import { FastModelPicker } from '@/components/console/intelligence/FastModelPicker';
import { FastModelTest } from '@/components/console/intelligence/FastModelTest';
import { FAILURE_KEYS } from '@/components/console/intelligence/intelligence-copy';
import type {
  AgentConfigPatch,
  AgentConfigView,
  BreakerInfo,
  FastModelOptions,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import {
  CONFIG_BOUNDS,
  describeTarget,
  isCompleteTarget,
  sameTarget,
} from '@/components/console/intelligence/intelligence-view';
import { NumberField } from '@/components/console/intelligence/NumberField';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';

export interface FastModelTabProps {
  config: AgentConfigView;
  breaker: BreakerInfo | null;
  onSave: SaveConfig;
  onResetBreaker: () => void;
  isResetting: boolean;
}

/** The fast model, how the reviewer behaves, and the breaker that guards both. */
export function FastModelTab(props: FastModelTabProps): ReactNode {
  const { t } = useI18n();
  const options = useAdminQuery(getFastModelOptions, []);
  if (options.loading) return <LoadingBlock label={t('common.state.loading')} />;
  if (options.error || !options.data) {
    return (
      <ErrorState
        title={t('intelligence.fast.loadFailed')}
        message={options.error?.message ?? ''}
        action={
          <Button size="sm" variant="secondary" onClick={options.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }
  const loaded = options.data;
  return (
    <div className="space-y-4">
      <TargetCard {...props} options={loaded} />
      <ReflectionCard config={props.config} onSave={props.onSave} />
      <BreakerCard
        breaker={props.breaker}
        config={props.config}
        onReset={props.onResetBreaker}
        isResetting={props.isResetting}
      />
    </div>
  );
}

type TargetCardProps = FastModelTabProps & { options: FastModelOptions };

function TargetCard({ config, options, onSave }: TargetCardProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const stored = config.fast.target;
  const [draft, setDraft] = useState(stored);
  const [isSaving, setIsSaving] = useState(false);
  const dirty = !sameTarget(draft, stored);
  const label = describeTarget(stored, options);

  async function save(target: typeof stored): Promise<void> {
    setIsSaving(true);
    const next = await onSave({ fast: { target } }, 'intelligence.fast.saveFailed');
    setIsSaving(false);
    if (!next) return;
    setDraft(next.fast.target);
    toasts.success('intelligence.fast.saved');
  }

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.fast.description')}>{t('intelligence.fast.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted">
          {label ? t('intelligence.fast.current', { label }) : t('intelligence.fast.none')}
        </p>
        <FastModelPicker value={draft} options={options} onChange={setDraft} disabled={isSaving} />
        <p className="rounded-md border border-border bg-surface-2 px-3 py-2 text-xs leading-5 text-muted">
          {t('intelligence.fast.privacy')} {t('intelligence.fast.sameModelHint')}
        </p>
        <FastModelTest target={draft} hasSubject={isCompleteTarget(draft) || stored !== null} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={!dirty || !isCompleteTarget(draft)}
            loading={isSaving}
            loadingLabel={t('common.state.working')}
            onClick={() => {
              void save(draft);
            }}
          >
            {t('intelligence.fast.save')}
          </Button>
          {stored ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={isSaving}
              onClick={() => {
                void save(null);
              }}
            >
              {t('intelligence.fast.clear')}
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function ReflectionCard({
  config,
  onSave,
}: Pick<FastModelTabProps, 'config' | 'onSave'>): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [draft, setDraft] = useState(config.reflection);
  const [timeoutMs, setTimeoutMs] = useState(config.fast.preflightTimeoutMs);
  const [isSaving, setIsSaving] = useState(false);
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(config.reflection) ||
    timeoutMs !== config.fast.preflightTimeoutMs;
  const seconds = Math.round(timeoutMs / 100) / 10;

  function set<K extends keyof typeof draft>(key: K, value: (typeof draft)[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save(): Promise<void> {
    setIsSaving(true);
    const next = await onSave(
      { reflection: draft, fast: { preflightTimeoutMs: timeoutMs } },
      'intelligence.review.saveFailed',
    );
    setIsSaving(false);
    if (next) toasts.success('intelligence.review.saved');
  }

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.review.description')}>
          {t('intelligence.review.title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-text">{t('intelligence.review.mode')}</legend>
          <ModeOption
            checked={draft.mode === 'after'}
            label={t('intelligence.review.modeAfter')}
            onSelect={() => {
              set('mode', 'after');
            }}
          />
          <ModeOption
            checked={draft.mode === 'preflight'}
            label={t('intelligence.review.modePreflight', { seconds })}
            // Preflight is not delivered yet: the server treats it as asynchronous, so the
            // option is shown but cannot be newly chosen (a saved value stays visible).
            isDisabled={draft.mode !== 'preflight'}
            hint={t('intelligence.review.modePreflightSoon')}
            onSelect={() => {
              set('mode', 'preflight');
            }}
          />
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label={t('intelligence.review.everyTurns')}
            value={draft.everyTurns}
            bounds={CONFIG_BOUNDS.everyTurns}
            onChange={(value) => {
              set('everyTurns', value);
            }}
          />
          <NumberField
            label={t('intelligence.review.contextTurns')}
            value={draft.contextTurns}
            bounds={CONFIG_BOUNDS.contextTurns}
            onChange={(value) => {
              set('contextTurns', value);
            }}
          />
          <NumberField
            label={t('intelligence.review.maxChars')}
            value={draft.maxChars}
            bounds={CONFIG_BOUNDS.maxChars}
            onChange={(value) => {
              set('maxChars', value);
            }}
          />
          <NumberField
            label={t('intelligence.review.maxPerConversation')}
            value={draft.maxPerConversation}
            bounds={CONFIG_BOUNDS.maxPerConversation}
            onChange={(value) => {
              set('maxPerConversation', value);
            }}
          />
          <NumberField
            label={t('intelligence.review.preflightTimeout')}
            value={Math.round(timeoutMs / 1000)}
            bounds={CONFIG_BOUNDS.preflightTimeoutSec}
            disabled={draft.mode !== 'preflight'}
            onChange={(value) => {
              setTimeoutMs(value * 1000);
            }}
          />
        </div>
        <Button
          size="sm"
          disabled={!dirty}
          loading={isSaving}
          loadingLabel={t('common.state.working')}
          onClick={() => {
            void save();
          }}
        >
          {t('intelligence.review.save')}
        </Button>
      </CardContent>
    </Card>
  );
}

function ModeOption({
  checked,
  label,
  onSelect,
  isDisabled = false,
  hint,
}: {
  checked: boolean;
  label: string;
  onSelect: () => void;
  isDisabled?: boolean;
  hint?: string;
}): ReactNode {
  return (
    <label
      className={`flex items-start gap-2 text-sm leading-6 ${
        isDisabled ? 'cursor-not-allowed text-muted' : 'cursor-pointer text-text'
      }`}
    >
      <input
        type="radio"
        name="review-mode"
        checked={checked}
        disabled={isDisabled}
        onChange={onSelect}
        className="mt-1.5 h-3.5 w-3.5 accent-[color:var(--brand)]"
      />
      <span>
        {label}
        {isDisabled && hint ? <span className="ml-2 text-xs text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

function BreakerCard({
  breaker,
  config,
  onReset,
  isResetting,
}: {
  breaker: BreakerInfo | null;
  config: AgentConfigView;
  onReset: () => void;
  isResetting: boolean;
}): ReactNode {
  const { t } = useI18n();
  const failures = breaker?.failures ?? 0;
  const max = breaker?.maxConsecutiveFailures ?? config.breaker.maxConsecutiveFailures;
  const cooldown = breaker?.cooldownSec ?? config.breaker.cooldownSec;
  const last = breaker?.lastFailure ?? null;
  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.breaker.hint')}>{t('intelligence.breaker.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <BreakerBadge breaker={breaker} resetting={isResetting} onReset={onReset} />
        <p className="tabular text-xs text-muted">
          {t('intelligence.breaker.failures', { count: failures, max })} ·{' '}
          {t('intelligence.breaker.cooldown', { minutes: Math.round(cooldown / 60) })}
        </p>
        {last ? (
          <p className="text-xs text-muted">
            {t('intelligence.breaker.lastFailure', { reason: t(FAILURE_KEYS[last]) })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
