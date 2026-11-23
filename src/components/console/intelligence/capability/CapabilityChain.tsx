'use client';

import { Check, Minus, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { listAgentModels, runCapabilityChain } from '@/components/console/api';
import {
  CHAIN_JUMPS,
  CHAIN_STATE_KEYS,
  CHAIN_STEP_KEYS,
  type ChainJump,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  USER_TIERS,
  type ChainStep,
  type ChainStepState,
  type UserTier,
} from '@/components/console/intelligence/capability/capability-types';
import {
  buildChainBody,
  failedSteps,
} from '@/components/console/intelligence/capability/capability-view';
import type { TabId } from '@/components/console/intelligence/intelligence-view';
import { describeFailure } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Field } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';

const TIER_LABEL_KEYS = {
  basic: 'capability.tier.basic',
  standard: 'capability.tier.standard',
  premium: 'capability.tier.premium',
} as const;

/** The mark is a shape as well as a colour, and the state is always written out beside it. */
const STATE_ICONS: Readonly<Record<ChainStepState, typeof Check>> = {
  pass: Check,
  fail: X,
  not_applicable: Minus,
};

const STATE_TONES: Readonly<Record<ChainStepState, string>> = {
  pass: 'text-success',
  fail: 'text-danger',
  not_applicable: 'text-muted',
};

/** Scroll to a block of the settings card and put the keyboard on its first control. */
function goToAnchor(id: string): void {
  const target = document.getElementById(id);
  if (target === null) return;
  target.scrollIntoView({ block: 'center' });
  const control = target.querySelector<HTMLElement>('button, input, select, textarea');
  (control ?? target).focus({ preventScroll: true });
}

interface JumpLinkProps {
  jump: ChainJump;
  onGoTab: (tab: TabId) => void;
}

function JumpLink({ jump, onGoTab }: JumpLinkProps): ReactNode {
  const { t } = useI18n();
  if (jump.kind === 'route') {
    return (
      <Link
        href={jump.href}
        className={
          'inline-flex min-h-10 items-center text-xs text-brand hover:underline ' +
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand'
        }
      >
        {t(jump.label)}
      </Link>
    );
  }
  return (
    <Button
      size="sm"
      variant="link"
      className="min-h-10"
      onClick={() => {
        if (jump.kind === 'tab') onGoTab(jump.tab);
        else goToAnchor(jump.id);
      }}
    >
      {t(jump.label)}
    </Button>
  );
}

interface StepRowProps {
  step: ChainStep;
  onGoTab: JumpLinkProps['onGoTab'];
}

function StepRow(props: StepRowProps): ReactNode {
  const { step, onGoTab } = props;
  const { t } = useI18n();
  const keys = CHAIN_STEP_KEYS[step.id];
  const Icon = STATE_ICONS[step.state];
  const jump = CHAIN_JUMPS[step.id];
  return (
    <li
      data-chain-step={step.id}
      data-chain-state={step.state}
      className="flex gap-3 border-b border-border py-2.5 last:border-b-0"
    >
      <Icon
        size={16}
        aria-hidden="true"
        className={cn('mt-0.5 shrink-0', STATE_TONES[step.state])}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-text">
          <span>{t(keys.label)}</span>
          <span className={cn('text-xs font-medium', STATE_TONES[step.state])}>
            {t(CHAIN_STATE_KEYS[step.state])}
          </span>
        </p>
        {step.state === 'fail' ? (
          <p className="text-xs leading-5 text-muted" data-chain-reason={step.id}>
            {t(keys.reason)}
          </p>
        ) : null}
        {step.state !== 'pass' && step.code.length > 0 ? (
          <p className="mono text-[11px] text-muted">
            {t('intelligence.capability.chainCode', { code: step.code })}
          </p>
        ) : null}
        {step.state === 'fail' && jump !== null ? <JumpLink jump={jump} onGoTab={onGoTab} /> : null}
      </div>
    </li>
  );
}

/** One line on top: how many gates are closed and which, or that every one is open. */
function Summary({ steps }: { steps: readonly ChainStep[] }): ReactNode {
  const { t } = useI18n();
  const failed = failedSteps(steps);
  if (failed.length === 0) {
    return (
      <p className="text-sm font-medium text-text" data-chain-summary="pass">
        {t('intelligence.capability.chainSummaryPass')}
      </p>
    );
  }
  const names = failed.map((step) => t(CHAIN_STEP_KEYS[step.id].label)).join(', ');
  const key =
    failed.length === 1
      ? 'intelligence.capability.chainSummaryOne'
      : 'intelligence.capability.chainSummaryMany';
  return (
    <p className="text-sm font-medium text-text" data-chain-summary="fail">
      {t(key, { count: failed.length, names })}
    </p>
  );
}

export interface ChainResultProps {
  steps: readonly ChainStep[] | null;
  failure: string | null;
  onGoTab: (tab: TabId) => void;
}

/** The result region: announced politely when it changes. */
export function ChainResult({ steps, failure, onGoTab }: ChainResultProps): ReactNode {
  const { t } = useI18n();
  return (
    <div aria-live="polite" className="space-y-3">
      {failure !== null ? (
        <p role="alert" className="text-xs text-danger">
          {failure}
        </p>
      ) : null}
      {steps === null && failure === null ? (
        <p className="text-xs text-muted">{t('intelligence.capability.chainEmpty')}</p>
      ) : null}
      {steps !== null && steps.length > 0 ? (
        <>
          <Summary steps={steps} />
          <ol aria-label={t('intelligence.capability.chainListLabel')}>
            {steps.map((step) => (
              <StepRow key={step.id} step={step} onGoTab={onGoTab} />
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}

export interface ChainFormProps {
  models: readonly string[];
  modelKey: string;
  tier: UserTier;
  isChecking: boolean;
  onModelKey: (modelKey: string) => void;
  onTier: (tier: UserTier) => void;
  onCheck: () => void;
}

/** The model and tier selects and the Check button (disabled while a check runs). */
export function ChainForm(props: ChainFormProps): ReactNode {
  const { models, modelKey, tier, isChecking, onModelKey, onTier, onCheck } = props;
  const { t } = useI18n();
  if (models.length === 0) {
    return <p className="text-xs text-muted">{t('intelligence.capability.chainNoModels')}</p>;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
      <Field label={t('intelligence.capability.chainModel')}>
        <Select
          value={modelKey}
          options={models.map((value) => ({ value, label: value }))}
          onChange={(event) => {
            onModelKey(event.target.value);
          }}
        />
      </Field>
      <Field label={t('intelligence.capability.dryRunTier')}>
        <Select
          value={tier}
          options={USER_TIERS.map((value) => ({ value, label: t(TIER_LABEL_KEYS[value]) }))}
          onChange={(event) => {
            onTier(event.target.value as UserTier);
          }}
        />
      </Field>
      <Button
        variant="primary"
        className="min-h-10"
        loading={isChecking}
        loadingLabel={t('intelligence.capability.chainChecking')}
        onClick={onCheck}
      >
        {t('intelligence.capability.chainCheck')}
      </Button>
    </div>
  );
}

export interface CapabilityChainProps {
  onGoTab: (tab: TabId) => void;
}

/** "Why did RSI Evolution get no hint?": every gate between the Agent and a hint, one by one. */
export function CapabilityChain({ onGoTab }: CapabilityChainProps): ReactNode {
  const { t, locale } = useI18n();
  const models = useAdminQuery(listAgentModels, []);
  const [chosen, setChosen] = useState('');
  const [tier, setTier] = useState<UserTier>('basic');
  const [steps, setSteps] = useState<ChainStep[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const names = (models.data ?? []).map((row) => row.modelId);
  const modelKey = names.includes(chosen) ? chosen : (names[0] ?? '');

  async function check(): Promise<void> {
    setIsChecking(true);
    setFailure(null);
    try {
      setSteps(await runCapabilityChain(buildChainBody({ modelKey, tier, locale })));
    } catch (cause) {
      setSteps(null);
      const reason = describeFailure(t, cause);
      setFailure(reason.length > 0 ? reason : t('intelligence.capability.chainFailed'));
    } finally {
      setIsChecking(false);
    }
  }

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.capability.chainDescription')}>
          {t('intelligence.capability.chainTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {models.error !== null ? (
          <p role="alert" className="text-xs text-danger">
            {t('intelligence.capability.chainModelsFailed')}
          </p>
        ) : null}
        <ChainForm
          models={names}
          modelKey={modelKey}
          tier={tier}
          isChecking={isChecking}
          onModelKey={setChosen}
          onTier={setTier}
          onCheck={() => {
            void check();
          }}
        />
        <ChainResult steps={steps} failure={failure} onGoTab={onGoTab} />
      </CardContent>
    </Card>
  );
}
