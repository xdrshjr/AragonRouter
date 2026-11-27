'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import { OutcomeBadge, stageLabel } from '@/components/console/trace/TraceBadges';
import type { TraceSpan } from '@/components/console/api';

/**
 * C-TRACE: the span timeline (spec §8.2 timeline tab).
 *
 * A gantt strip rather than a table: the drawer's job is to answer "where did the time go",
 * and a bar chart answers it before the numbers do. Skipped and truncated spans are drawn as
 * hatched/dashed segments instead of being left out, because a gap that silently disappears
 * is exactly the failure mode this layer exists to prevent (AC-11).
 *
 * The whole row is also readable as text (`aria-label` carries phase, result and duration),
 * so the chart is not the only way to consume it.
 */

export interface TraceTimelineProps {
  spans: readonly TraceSpan[];
  /** Total wall clock of the request, used to scale the bars. */
  totalMs: number;
}

/** Bar width as a share of the request, floored so a 1 ms span is still visible. */
function widthOf(span: TraceSpan, totalMs: number): number {
  const latency = span.latencyMs ?? 0;
  if (totalMs <= 0) return 100;
  return Math.max(1.2, Math.min(100, (latency / totalMs) * 100));
}

/** Left offset of a span, measured from the first span's start. */
function offsetOf(span: TraceSpan, firstStart: number, totalMs: number): number {
  if (totalMs <= 0) return 0;
  const started = Date.parse(span.startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.min(100, ((started - firstStart) / totalMs) * 100));
}

/** The dashes/hollow treatment that reads as "not a normal span". */
function barClass(outcome: TraceSpan['outcome']): string {
  if (outcome === 'ok') return 'bg-brand';
  if (outcome === 'failed' || outcome === 'denied') return 'bg-danger';
  if (outcome === 'aborted') return 'bg-warning';
  // skipped / truncated: visible, but clearly not a measured interval.
  return 'border border-dashed border-border-strong bg-transparent';
}

export function TraceTimeline({ spans, totalMs }: TraceTimelineProps): ReactNode {
  const { t } = useI18n();

  if (spans.length === 0) {
    return <TraceEmptyState reason="not_captured" />;
  }

  const firstStart = Date.parse(spans[0]?.startedAt ?? '');
  const skipped = spans.filter((span) => span.outcome === 'skipped' || span.outcome === 'truncated').length;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] leading-4 text-muted">
        {t('trace.timeline.stageCount', { total: spans.length, skipped })}
      </p>
      <ol className="flex flex-col gap-1.5">
        {spans.map((span) => {
          const latency = span.latencyMs ?? 0;
          const label = stageLabel(t, span.stage);
          return (
            <li key={span.seq} className="flex items-center gap-2">
              <span className="w-32 shrink-0 truncate text-[11px] leading-4 text-muted">
                {label}
                {span.attempt !== null ? ` #${span.attempt}` : ''}
              </span>
              <span
                className="relative h-3 min-w-0 flex-1 rounded bg-surface-2"
                role="img"
                aria-label={`${label} · ${t(`trace.outcome.${span.outcome}` as never)} · ${latency}ms`}
              >
                <span
                  className={cn('absolute inset-y-0 rounded', barClass(span.outcome))}
                  style={{
                    left: `${offsetOf(span, firstStart, totalMs)}%`,
                    width: `${widthOf(span, totalMs)}%`,
                  }}
                />
              </span>
              <span className="tabular w-16 shrink-0 text-right text-[11px] leading-4 text-muted">
                {latency > 0 ? `${latency}ms` : '—'}
              </span>
              <OutcomeBadge outcome={span.outcome} />
              {span.bodies.length > 0 ? (
                <span className="tabular shrink-0 text-[11px] text-muted">
                  {t('trace.timeline.bodyCount', { count: span.bodies.length })}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2 text-[11px] text-muted">
        <Legend className="bg-brand" label={t('trace.timeline.legend.ok')} />
        <Legend className="border border-dashed border-border-strong bg-transparent" label={t('trace.timeline.legend.skipped')} />
        <Legend className="border border-dashed border-[color:var(--warning)] bg-transparent" label={t('trace.timeline.legend.truncated')} />
        <Legend className="bg-danger" label={t('trace.timeline.legend.failed')} />
        <Legend className="bg-warning" label={t('trace.timeline.legend.aborted')} />
        <Legend className="bg-danger/60" label={t('trace.timeline.legend.denied')} />
      </div>
    </div>
  );
}

/** One legend swatch: colour plus a word, never colour alone (spec §8.3 accessibility). */
function Legend({ className, label }: { className: string; label: string }): ReactNode {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn('h-2.5 w-4 rounded-sm', className)} />
      {label}
    </span>
  );
}
