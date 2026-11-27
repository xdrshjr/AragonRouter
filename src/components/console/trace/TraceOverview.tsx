'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Badge } from '@/components/ui/Badge';
import { AgentAppliedChips, CaptureModeBadge, CaptureStateBadge } from '@/components/console/trace/TraceBadges';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import { formatDateTimeShort } from '@/components/console/format';
import type { TraceDetail } from '@/components/console/api';

/**
 * C-TRACE: the overview card (spec §8.2 overview tab).
 *
 * The design's target for this panel is "three seconds": did it succeed, who helped, how long
 * did it take, how much evidence exists. Everything below is one of those four answers, in
 * that order, so an administrator who reads only this tab is not misled about the request.
 */

export interface TraceOverviewProps {
  detail: TraceDetail;
}

/** One label/value pair; a missing value prints an explicit dash, never an empty cell. */
function Field({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[11px] leading-4 text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-xs leading-5 text-text">{children}</dd>
    </div>
  );
}

/** Bytes as a short human string: the drawer shows sizes next to digests, not raw counts only. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function TraceOverview({ detail }: TraceOverviewProps): ReactNode {
  const { t } = useI18n();
  const { trace, rsi } = detail;
  const rsiTotal = rsi.applied.reflection + rsi.applied.gene + rsi.applied.memory;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <CaptureStateBadge state={trace.captureState} />
        <CaptureModeBadge mode={trace.captureMode} />
        {trace.truncated ? <Badge tone="warning">{t('trace.overview.truncated')}</Badge> : null}
        <AgentAppliedChips code={trace.agentApplied} />
      </div>

      {trace.captureState === 'partial' ? (
        <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-[11px] leading-4 text-text">
          {t('trace.state.partialHint')}
        </p>
      ) : null}
      {trace.captureState === 'aborted' ? (
        <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-[11px] leading-4 text-text">
          {t('trace.state.abortedHint')}
        </p>
      ) : null}
      {trace.captureState === 'failed' ? (
        <p className="rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 text-[11px] leading-4 text-text">
          {t('trace.state.failedHint')}
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Field label={t('trace.overview.status')}>
          <span className="mono tabular">{trace.status ?? '—'}</span>
        </Field>
        <Field label={t('trace.overview.model')}>
          <span className="mono">{trace.model ?? '—'}</span>
        </Field>
        <Field label={t('trace.overview.routeModel')}>
          <span className="mono">{trace.routeModel ?? '—'}</span>
        </Field>
        <Field label={t('trace.overview.upstreamModel')}>
          <span className="mono">{trace.upstreamModel ?? '—'}</span>
        </Field>
        <Field label={t('trace.overview.protocol')}>
          <span className="mono">{trace.protocol}</span>
        </Field>
        <Field label={t('trace.overview.stream')}>
          {trace.stream ? t('trace.overview.streamYes') : t('trace.overview.streamNo')}
        </Field>
        <Field label={t('trace.overview.user')}>
          {trace.user?.username ?? '—'}
          {trace.user?.tier ? <span className="ml-1 text-muted">({trace.user.tier})</span> : null}
        </Field>
        <Field label={t('trace.overview.key')}>
          <span className="mono">{trace.key?.name ?? trace.key?.prefix ?? '—'}</span>
        </Field>
        <Field label={t('trace.overview.tokens')}>
          <span className="tabular">
            {detail.usage.inputTokens ?? '—'} / {detail.usage.outputTokens ?? '—'}
          </span>
        </Field>
        <Field label={t('trace.overview.latency')}>
          <span className="tabular">
            {detail.trace.completedAt
              ? `${Math.max(
                  0,
                  Date.parse(detail.trace.completedAt) - Date.parse(detail.trace.createdAt),
                )} ms`
              : '—'}
          </span>
        </Field>
        <Field label={t('trace.overview.bytes')}>
          <span className="tabular">
            {formatBytes(trace.requestBytes)} / {formatBytes(trace.responseBytes)}（{formatBytes(trace.storedBodyBytes)}）
          </span>
        </Field>
        <Field label={t('trace.overview.expires')}>
          <span className="tabular">{formatDateTimeShort(trace.expiresAt)}</span>
        </Field>
      </dl>

      <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-2 px-3 py-2">
        <p className="text-[11px] leading-4 text-muted">
          {t('trace.overview.agentApplied')}
        </p>
        {rsiTotal > 0 ? (
          <p className="text-xs leading-5 text-text">
            {t('trace.overview.rsiSummary', {
              reflection: rsi.applied.reflection,
              gene: rsi.applied.gene,
              memory: rsi.applied.memory,
            })}
            <span className="ml-2 text-muted">
              {t('trace.rsi.unitsUsed', { used: rsi.units.used, budget: rsi.units.budget })}
            </span>
          </p>
        ) : (
          <p className="text-xs leading-5 text-muted">{t('trace.overview.rsiNone')}</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] leading-4 text-muted">{t('trace.overview.redactionsLabel')}</p>
        <p className="text-xs leading-5 text-text">
          {trace.redactionHits > 0
            ? t('trace.overview.redactions', { count: trace.redactionHits })
            : t('trace.overview.redactionsNone')}
          <span className="ml-2 text-muted">v{trace.redactionVersion}</span>
        </p>
      </div>

      {trace.captureState === 'failed' ? <TraceEmptyState reason="flush_failed" /> : null}
      {trace.captureMode === 'meta' ? <TraceEmptyState reason="meta_mode" /> : null}
    </div>
  );
}
