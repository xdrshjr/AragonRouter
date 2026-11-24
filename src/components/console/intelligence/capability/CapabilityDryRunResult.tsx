'use client';

import { useState, type ReactNode } from 'react';
import {
  EXAMPLE_KEYS,
  EXECUTOR_HINT_KEYS,
  EXECUTOR_KEYS,
  MODE_KEYS,
  describeReason,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  IntakeResultBlock,
} from '@/components/console/intelligence/capability/CapabilityDryRunIntake';
import type {
  CapabilityDryRunResult,
  CapabilityId,
} from '@/components/console/intelligence/capability/capability-types';
import {
  DRY_RUN_EXAMPLES,
  type DryRunExample,
} from '@/components/console/intelligence/capability/capability-view';
import { CAPABILITY_NAME_KEYS } from '@/components/console/media/media-copy';
import { Badge } from '@/components/ui/Badge';
import { CopyButton } from '@/components/ui/CopyButton';
import { useI18n } from '@/i18n/LocaleProvider';

function IdList({ ids, empty }: { ids: readonly CapabilityId[]; empty: string }): ReactNode {
  const { t } = useI18n();
  if (ids.length === 0) return <span className="text-muted">{empty}</span>;
  return <span>{ids.map((id) => t(CAPABILITY_NAME_KEYS[id])).join(', ')}</span>;
}

function Block({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section aria-label={title} className="space-y-1.5">
      <h3 className="text-xs font-medium text-text">{title}</h3>
      <div className="text-sm text-text">{children}</div>
    </section>
  );
}

/** The envelope as it would be sent, in a box a keyboard user can focus, select and copy. */
function EnvelopeBox({ envelope, units, budget }: {
  envelope: string;
  units: number;
  budget: number;
}): ReactNode {
  const { t } = useI18n();
  const [copyFailed, setCopyFailed] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="tabular text-[11px] text-muted" data-dry-run-units="true">
          {t('intelligence.capability.unitsOf', { units, budget })}
        </p>
        <CopyButton
          className="min-h-10"
          value={envelope}
          label={t('intelligence.capability.envelopeCopy')}
          onResult={(ok) => {
            setCopyFailed(!ok);
          }}
        />
      </div>
      <pre
        tabIndex={0}
        aria-label={t('intelligence.capability.envelopeTitle')}
        className={
          'mono max-h-72 select-all overflow-auto whitespace-pre-wrap break-words rounded-md ' +
          'border border-border bg-surface-2 p-3 text-[11px] leading-5 text-text ' +
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand'
        }
      >
        {envelope}
      </pre>
      {copyFailed ? (
        <p role="status" className="text-xs text-warning">
          {t('intelligence.capability.copyUnavailable')}
        </p>
      ) : null}
    </div>
  );
}

export interface DryRunResultViewProps {
  result: CapabilityDryRunResult;
  /** The configured card budget, shown next to the units the block would use. */
  budgetUnits: number;
}

/** What one dry run found: hits, the client's executor, usable needs, the block and why. */
export function CapabilityDryRunResultView(props: DryRunResultViewProps): ReactNode {
  const { result, budgetUnits } = props;
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-dry-run-result="true">
      {result.intake ? <IntakeResultBlock intake={result.intake} /> : null}
      <Block title={t('intelligence.capability.hitsTitle')}>
        {result.hits.length === 0 ? (
          <span className="text-muted">{t('intelligence.capability.hitsNone')}</span>
        ) : (
          <ul className="space-y-1" data-dry-run="hits">
            {result.hits.map((hit) => (
              <li key={`${hit.id}-${hit.rule}`} className="flex flex-wrap items-center gap-2">
                <span>{t(CAPABILITY_NAME_KEYS[hit.id])}</span>
                <Badge mono>{hit.rule}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block title={t('intelligence.capability.executorTitle')}>
        <p data-dry-run="executor">{t(EXECUTOR_KEYS[result.executor])}</p>
        <p className="text-xs text-muted">{t(EXECUTOR_HINT_KEYS[result.executor])}</p>
      </Block>
      <Block title={t('intelligence.capability.usableTitle')}>
        <p className="text-xs">
          {t('intelligence.capability.usableLine')}{' '}
          <IdList ids={result.usable} empty={t('intelligence.capability.listNone')} />
        </p>
        <p className="text-xs">
          {t('intelligence.capability.unmetLine')}{' '}
          <IdList ids={result.unmet} empty={t('intelligence.capability.listNone')} />
        </p>
      </Block>
      <Block title={t('intelligence.capability.envelopeTitle')}>
        <p className="mb-2 text-xs text-muted">
          {t('intelligence.capability.modeLine', { mode: t(MODE_KEYS[result.mode]) })}
        </p>
        {result.envelope === null ? (
          <p className="text-xs text-muted" data-dry-run="no-envelope">
            {t('intelligence.capability.envelopeNone')}
          </p>
        ) : (
          <EnvelopeBox envelope={result.envelope} units={result.units} budget={budgetUnits} />
        )}
      </Block>
      <Block title={t('intelligence.capability.menuDecisionTitle')}>
        {result.menu.wouldShow ? (
          <p data-dry-run="menu">
            {t('intelligence.capability.menuDecisionShow')}{' '}
            <IdList ids={result.menu.ids} empty={t('intelligence.capability.listNone')} />
          </p>
        ) : (
          <p className="text-xs text-muted" data-dry-run="menu">
            {t('intelligence.capability.menuDecisionHide', {
              reason: describeReason(t, result.menu.reason ?? ''),
            })}
          </p>
        )}
      </Block>
      <Block title={t('intelligence.capability.reasonsTitle')}>
        {result.reasons.length === 0 ? (
          <span className="text-xs text-muted">{t('intelligence.capability.reasonsNone')}</span>
        ) : (
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted" data-dry-run="reasons">
            {result.reasons.map((reason) => (
              <li key={reason}>{describeReason(t, reason)}</li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}

/** Three sentences to try: one Chinese, one English, one that must stay silent. */
export function DryRunExamples(props: {
  onPick: (example: DryRunExample) => void;
}): ReactNode {
  const { onPick } = props;
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-dry-run="examples">
      <p className="text-xs text-muted">{t('intelligence.capability.examplesTitle')}</p>
      <ul className="space-y-2">
        {DRY_RUN_EXAMPLES.map((example) => (
          <li key={example.id}>
            <button
              type="button"
              onClick={() => {
                onPick(example);
              }}
              className={
                'min-h-10 w-full rounded-md border border-border px-3 py-2 text-left ' +
                'hover:border-border-strong focus-visible:outline focus-visible:outline-2 ' +
                'focus-visible:outline-brand'
              }
            >
              <span className="block text-[11px] text-muted">{t(EXAMPLE_KEYS[example.id])}</span>
              <span className="block break-words text-sm text-text">{example.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
