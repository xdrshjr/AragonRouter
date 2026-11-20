'use client';

import { useState, type ReactNode } from 'react';
import { dryRunGuidance } from '@/components/console/api';
import {
  DRY_RUN_TIER_KEYS,
  EXCLUDED_REASON_KEYS,
} from '@/components/console/intelligence/intelligence-copy';
import {
  DRY_RUN_TIERS,
  type DryRunResult,
  type DryRunTier,
} from '@/components/console/intelligence/guidance-types';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Drawer } from '@/components/ui/Drawer';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceDryRunProps {
  open: boolean;
  modelIds: readonly string[];
  onClose: () => void;
}

function Notes({ result, tier }: { result: DryRunResult; tier: DryRunTier }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-1 text-xs leading-5 text-muted">
      <p>{t('intelligence.guidance.upperBound')}</p>
      {tier === 'admin' ? <p>{t('intelligence.guidance.adminNote')}</p> : null}
      {result.enabled ? null : <p className="text-warning">{t('intelligence.guidance.offNote')}</p>}
    </div>
  );
}

function Columns({ result }: { result: DryRunResult }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section aria-label={t('intelligence.guidance.deliveredTitle')} className="space-y-2">
        <h3 className="text-xs font-medium text-text">{t('intelligence.guidance.deliveredTitle')}</h3>
        {result.picks.length === 0 ? (
          <p className="text-xs text-muted">{t('intelligence.guidance.noneDelivered')}</p>
        ) : (
          <ul className="space-y-1.5" data-dry-run="delivered">
            {result.picks.map((pick) => (
              <li key={pick.id} className="flex flex-wrap items-center gap-1.5 text-sm text-text">
                <span className="min-w-0 break-words">{pick.title}</span>
                {pick.always ? <Badge tone="brand">{t('intelligence.guidance.always')}</Badge> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={t('intelligence.guidance.excludedTitle')} className="space-y-2">
        <h3 className="text-xs font-medium text-text">{t('intelligence.guidance.excludedTitle')}</h3>
        {result.excluded.length === 0 ? (
          <p className="text-xs text-muted">{t('intelligence.guidance.noneExcluded')}</p>
        ) : (
          <ul className="space-y-1.5" data-dry-run="excluded">
            {result.excluded.map((entry) => (
              <li key={`${entry.id}-${entry.reason}`} className="text-sm text-text">
                <span className="break-words">{entry.title}</span>
                <span className="block text-[11px] text-muted" data-reason={entry.reason}>
                  {t(EXCLUDED_REASON_KEYS[entry.reason])}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** The result of one dry run: the two columns, the caveats and the collapsed envelope. */
export interface DryRunResultViewProps {
  result: DryRunResult;
  tier: DryRunTier;
}

export function DryRunResultView({ result, tier }: DryRunResultViewProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-dry-run-result="true">
      <Columns result={result} />
      <p className="text-[11px] text-muted tabular">
        {t('intelligence.guidance.unitsUsed', { units: result.units, budget: result.budgetUnits })}
      </p>
      <Notes result={result} tier={tier} />
      {result.block ? (
        <details className="rounded-md border border-border bg-surface-2 p-3">
          <summary className="cursor-pointer text-xs font-medium text-text">
            {t('intelligence.guidance.blockTitle')}
          </summary>
          <div className="mt-2 space-y-2">
            <CopyButton value={result.block} label={t('intelligence.guidance.blockCopy')} />
            <pre className="mono whitespace-pre-wrap break-words text-[11px] leading-5 text-text">
              {result.block}
            </pre>
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** Ask what a model and tier would receive for a message; nothing is sent or stored. */
export function GuidanceDryRun({ open, modelIds, onClose }: GuidanceDryRunProps): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [model, setModel] = useState('');
  const [tier, setTier] = useState<DryRunTier>('basic');
  const [message, setMessage] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<DryRunResult | null>(null);
  const ready = model.trim().length > 0 && message.trim().length > 0;

  async function run(): Promise<void> {
    setIsRunning(true);
    try {
      setResult(await dryRunGuidance({ model: model.trim(), tier, message: message.trim() }));
    } catch (cause) {
      toasts.failure(cause, 'intelligence.guidance.dryRunFailed');
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      busy={isRunning}
      className="sm:w-[36rem]"
      title={t('intelligence.guidance.dryRunTitle')}
      description={t('intelligence.guidance.dryRunDescription')}
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={isRunning}>
            {t('intelligence.guidance.dryRunClose')}
          </Button>
          <Button
            size="sm"
            disabled={!ready}
            loading={isRunning}
            loadingLabel={t('intelligence.guidance.dryRunRunning')}
            onClick={() => {
              void run();
            }}
          >
            {t('intelligence.guidance.dryRunRun')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('intelligence.guidance.dryRunModel')}>
          {({ id, describedBy }) => (
            <>
              <Input
                id={id}
                aria-describedby={describedBy}
                list={`${id}-models`}
                value={model}
                mono
                onChange={(event) => {
                  setModel(event.target.value);
                }}
              />
              <datalist id={`${id}-models`}>
                {modelIds.map((entry) => (
                  <option key={entry} value={entry} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label={t('intelligence.guidance.dryRunTier')}>
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={tier}
              options={DRY_RUN_TIERS.map((value) => ({ value, label: t(DRY_RUN_TIER_KEYS[value]) }))}
              onChange={(event) => {
                setTier(event.target.value as DryRunTier);
              }}
            />
          )}
        </Field>
        <Field label={t('intelligence.guidance.dryRunMessage')}>
          <Textarea
            rows={4}
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
            }}
          />
        </Field>
        {result ? <DryRunResultView result={result} tier={tier} /> : null}
      </div>
    </Drawer>
  );
}
