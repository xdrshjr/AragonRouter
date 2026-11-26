'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { endReasonKey, outcomeKey, reportedByKey, runStatusKey } from '@/components/console/graphs/graph-copy';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphRunTimelineView } from '@/components/console/graphs/graph-types';

export interface GraphRunTimelineProps {
  timeline: GraphRunTimelineView | null;
  /** Node id → title, so a step reads as "Check the facts" rather than `n_ab12cd34`. */
  titles: ReadonlyMap<string, string>;
}

function toneOf(outcome: string | null): 'success' | 'warning' | 'danger' | 'neutral' {
  if (outcome === 'ok') return 'success';
  if (outcome === 'deviated' || outcome === 'blocked') return 'warning';
  if (outcome === 'timeout') return 'danger';
  return 'neutral';
}

/**
 * The run timeline (spec GW item 72).
 *
 * Every row answers three questions at once: which step, what the verdict was, and *who* said so.
 * `reported_by` is the column that makes the platform's honesty visible - "the client claimed
 * done" and "the platform verified done" are different facts, and `deviated` is where a claim
 * failed its own acceptance sentence.
 */
export function GraphRunTimeline({ timeline, titles }: GraphRunTimelineProps): ReactNode {
  const { t } = useI18n();
  if (!timeline) return <p className="text-xs text-muted">{t('graph.runs.empty')}</p>;
  const reason = endReasonKey(timeline.endReason);
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3">
      <header className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-xs text-muted">{timeline.id}</span>
        <Badge tone={timeline.status === 'completed' ? 'success' : timeline.status === 'failed' ? 'danger' : 'neutral'} dot>
          {t(runStatusKey(timeline.status))}
        </Badge>
        <Badge tone="neutral" mono>
          {t('graph.runs.steps', { done: timeline.stepsDone })}
        </Badge>
        {reason ? <Badge tone="warning">{t(reason)}</Badge> : null}
        <span className="ml-auto text-[11px] text-muted">
          {t('graph.runs.currentNode')}: {timeline.currentNodeTitle ?? timeline.currentNodeId}
        </span>
      </header>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted">{t('graph.runs.timeline')}</h3>
      {timeline.steps.length === 0 ? (
        <p className="text-xs text-muted">{t('graph.runs.empty')}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {timeline.steps.map((step) => {
            const outcome = outcomeKey(step.outcome);
            const reported = reportedByKey(step.reportedBy);
            return (
              <li
                key={`${step.seq}-${step.nodeId}`}
                className={cn(
                  'flex items-center gap-2 rounded border border-border bg-surface-2 px-2 py-1 text-xs',
                )}
              >
                <span className="w-6 shrink-0 font-mono tabular-nums text-muted">{step.seq}</span>
                <span className="truncate text-text">{titles.get(step.nodeId) ?? step.nodeId}</span>
                {outcome ? <Badge tone={toneOf(step.outcome)} size="sm">{t(outcome)}</Badge> : null}
                {reported ? <span className="text-[11px] text-muted">{t(reported)}</span> : null}
                {step.latencyMs === null ? null : (
                  <span className="ml-auto font-mono text-[11px] tabular-nums text-muted">{step.latencyMs} ms</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
