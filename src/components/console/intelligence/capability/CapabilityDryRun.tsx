'use client';

import { useId, useState, type ReactNode } from 'react';
import { runCapabilityDryRun } from '@/components/console/api';
import {
  CapabilityDryRunResultView,
  DryRunExamples,
} from '@/components/console/intelligence/capability/CapabilityDryRunResult';
import {
  DRY_RUN_TEXT_MAX,
  USER_TIERS,
  type CapabilityDryRunRequest,
  type CapabilityDryRunResult,
  type UserTier,
} from '@/components/console/intelligence/capability/capability-types';
import {
  buildDryRunBody,
  canRunDryRun,
} from '@/components/console/intelligence/capability/capability-view';
import { describeFailure } from '@/components/console/intelligence/use-intelligence-toast';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useI18n } from '@/i18n/LocaleProvider';

const TIER_LABEL_KEYS = {
  basic: 'capability.tier.basic',
  standard: 'capability.tier.standard',
  premium: 'capability.tier.premium',
} as const;

export interface DryRunButtonProps {
  canRun: boolean;
  isRunning: boolean;
  onRun: () => void;
}

/** Disabled while the message is unusable, and disabled with a spinner while a run is pending. */
export function DryRunButton({ canRun, isRunning, onRun }: DryRunButtonProps): ReactNode {
  const { t } = useI18n();
  return (
    <Button
      variant="primary"
      className="min-h-10"
      disabled={!canRun}
      loading={isRunning}
      loadingLabel={t('intelligence.capability.dryRunRunning')}
      onClick={onRun}
    >
      {t('intelligence.capability.dryRunRun')}
    </Button>
  );
}

interface DryRunFieldsProps {
  text: string;
  hasShell: boolean;
  tier: UserTier;
  onText: (text: string) => void;
  onShell: (hasShell: boolean) => void;
  onTier: (tier: UserTier) => void;
}

/** The message box, the shell checkbox and the tier select, each with a visible label. */
function DryRunFields(props: DryRunFieldsProps): ReactNode {
  const { text, hasShell, tier, onText, onShell, onTier } = props;
  const { t } = useI18n();
  const shellId = useId();
  return (
    <>
      <Field
        label={t('intelligence.capability.dryRunText')}
        hint={t('intelligence.capability.dryRunTextHint', { max: DRY_RUN_TEXT_MAX })}
      >
        <Textarea
          rows={3}
          maxLength={DRY_RUN_TEXT_MAX}
          value={text}
          onChange={(event) => {
            onText(event.target.value);
          }}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <label
          htmlFor={shellId}
          className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-text"
        >
          <Checkbox
            id={shellId}
            label={t('intelligence.capability.dryRunShell')}
            checked={hasShell}
            onCheckedChange={onShell}
          />
          <span>{t('intelligence.capability.dryRunShell')}</span>
        </label>
        <Field label={t('intelligence.capability.dryRunTier')}>
          <Select
            value={tier}
            options={USER_TIERS.map((value) => ({ value, label: t(TIER_LABEL_KEYS[value]) }))}
            onChange={(event) => {
              onTier(event.target.value as UserTier);
            }}
          />
        </Field>
      </div>
    </>
  );
}

interface DryRunState {
  result: CapabilityDryRunResult | null;
  failure: string | null;
  isRunning: boolean;
  run: (body: CapabilityDryRunRequest) => Promise<void>;
}

/** One dry run at a time: a failure clears the old result, a success clears the old failure. */
function useDryRun(): DryRunState {
  const { t } = useI18n();
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<CapabilityDryRunResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(body: CapabilityDryRunRequest): Promise<void> {
    setIsRunning(true);
    setFailure(null);
    try {
      setResult(await runCapabilityDryRun(body));
    } catch (cause) {
      setResult(null);
      const reason = describeFailure(t, cause);
      setFailure(reason.length > 0 ? reason : t('intelligence.capability.dryRunFailed'));
    } finally {
      setIsRunning(false);
    }
  }

  return { result, failure, isRunning, run };
}

export interface CapabilityDryRunProps {
  /** The configured card budget, for the "units of budget" line. */
  budgetUnits: number;
}

/**
 * Ask what the router would add for one sentence and one kind of client. Read-only on the
 * server: no model call, no real credential, nothing stored.
 */
export function CapabilityDryRun({ budgetUnits }: CapabilityDryRunProps): ReactNode {
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const [hasShell, setHasShell] = useState(false);
  const [tier, setTier] = useState<UserTier>('basic');
  const { result, failure, isRunning, run } = useDryRun();

  return (
    <Card>
      <CardHeader divided>
        <CardTitle description={t('intelligence.capability.dryRunDescription')}>
          {t('intelligence.capability.dryRunTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <DryRunFields
          text={text}
          hasShell={hasShell}
          tier={tier}
          onText={setText}
          onShell={setHasShell}
          onTier={setTier}
        />
        <DryRunButton
          canRun={canRunDryRun(text)}
          isRunning={isRunning}
          onRun={() => {
            void run(buildDryRunBody({ text, hasShell, tier, locale }));
          }}
        />
        <div aria-live="polite" className="space-y-4">
          {failure ? (
            <p role="alert" className="text-xs text-danger">
              {failure}
            </p>
          ) : null}
          {result ? (
            <CapabilityDryRunResultView result={result} budgetUnits={budgetUnits} />
          ) : (
            <DryRunExamples onPick={(example) => setText(example.text)} />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
