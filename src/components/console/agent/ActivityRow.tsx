'use client';

import { useState, type ReactNode } from 'react';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { AdviceRating } from '@/components/console/agent/AdviceRating';
import { describeRun, describeRunCapability, RUN_STATUS_KEYS } from '@/components/console/agent/agent-copy';
import type { AgentRun, RunStatus } from '@/components/console/agent/agent-types';
import {
  formatClock,
  guidanceTitlesOf,
  isoOf,
  runAdvice,
  runCapabilityHint,
  runCapabilityNeeds,
} from '@/components/console/agent/agent-view';
import { useI18n } from '@/i18n/LocaleProvider';

const STATUS_TONES: Readonly<Record<RunStatus, BadgeTone>> = {
  ok: 'success',
  advice: 'brand',
  empty: 'neutral',
  skipped: 'neutral',
  failed: 'danger',
  dropped: 'neutral',
  timeout: 'warning',
  invalid_output: 'warning',
};

export interface ActivityRowProps {
  run: AgentRun;
  /** Hide the clock (the overview card shows a shorter row). */
  showTime?: boolean;
}

/**
 * One line of the activity stream: when, what happened, on which model and key. A review
 * that produced advice can be expanded to show exactly the text that was added.
 */
export function ActivityRow({ run, showTime = true }: ActivityRowProps): ReactNode {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const advice = runAdvice(run);
  const guidanceTitles = guidanceTitlesOf(run);
  const capabilityHint = runCapabilityHint(run);
  const needs = runCapabilityNeeds(run);
  const meta = [
    run.model ? t('agent.activity.viaModel', { model: run.model }) : null,
    run.keyName ? t('agent.activity.viaKey', { name: run.keyName }) : null,
  ].filter((part): part is string => part !== null);
  return (
    <li className="flex gap-3 py-2.5" data-run-kind={run.kind} data-run-status={run.status}>
      {showTime ? (
        <time
          dateTime={isoOf(run.at) ?? undefined}
          className="mono w-11 shrink-0 pt-0.5 text-[11px] text-muted"
        >
          {formatClock(run.at)}
        </time>
      ) : null}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 break-words text-sm text-text">{describeRun(t, run)}</p>
          <Badge tone={STATUS_TONES[run.status]} dot>
            {t(RUN_STATUS_KEYS[run.status])}
          </Badge>
        </div>
        {meta.length > 0 ? <p className="break-words text-[11px] text-muted">{meta.join(' · ')}</p> : null}
        {guidanceTitles.length > 0 ? (
          <p className="break-words text-[11px] text-muted" data-guidance-titles="true">
            {t('agent.activity.guidanceUsed', { titles: guidanceTitles.join(', ') })}
          </p>
        ) : null}
        {capabilityHint ? (
          <p className="break-words text-[11px] text-muted" data-capability-hint="true">
            {describeRunCapability(t, capabilityHint)}
          </p>
        ) : null}
        {needs.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" data-capability-needs="true">
            {needs.map((id) => (
              <li key={id}>
                <Badge mono>{t('agent.capability.needChip', { id })}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
        {advice ? (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((current) => !current)}
                className="text-xs text-brand hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
              >
                {open ? t('agent.activity.hideAdvice') : t('agent.activity.showAdvice')}
              </button>
              {run.status === 'advice' ? <AdviceRating run={run} /> : null}
            </div>
            {open ? (
              <blockquote className="mt-1.5 rounded-md border border-border bg-surface-2 p-3 text-xs leading-5 text-text">
                <span className="mb-1 block text-[11px] text-muted">{t('agent.activity.adviceLabel')}</span>
                <span className="whitespace-pre-wrap break-words">{advice}</span>
              </blockquote>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
