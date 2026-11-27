'use client';

import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import { statusTone } from '@/components/console/format';
import type { TraceRouting } from '@/components/console/api';

/**
 * C-TRACE: the upstream tab (spec §8.2 upstream tab, AC-8).
 *
 * Each row is one upstream attempt: provider, credential, egress node, status, latency and -
 * when it failed - the sentence `describeFetchError()` produced. The retry marker is the
 * question an operator actually asks ("did the gateway give up too early?"), so it is a
 * labelled fact rather than an inference from the status code.
 */

export interface TraceUpstreamPanelProps {
  routing: TraceRouting;
  captureMode: 'meta' | 'full';
}

export function TraceUpstreamPanel({ routing, captureMode }: TraceUpstreamPanelProps): ReactNode {
  const { t } = useI18n();

  if (routing.chain.length === 0) {
    if (captureMode === 'meta') return <TraceEmptyState reason="meta_mode" />;
    // A routed request always attempts something, so an empty chain under a full capture means
    // the spans were not stored - a different statement from "no upstream call happened".
    return routing.targetsConsidered === null ? (
      <TraceEmptyState reason="not_captured" hint={t('trace.upstream.notCaptured')} />
    ) : (
      <TraceEmptyState reason="not_captured" hint={t('trace.upstream.none')} />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        {routing.strategy ? (
          <Badge tone="neutral">
            {t('trace.upstream.strategy')}: {routing.strategy}
          </Badge>
        ) : null}
        {routing.targetsConsidered !== null ? (
          <Badge tone="neutral">
            {t('trace.upstream.targets')}: {routing.targetsConsidered}
          </Badge>
        ) : null}
        <Badge tone="neutral">{t('trace.upstream.attempt', { n: routing.attempts })}</Badge>
      </header>

      <ol className="flex flex-col gap-2">
        {routing.chain.map((hop, index) => {
          const failed = hop.status !== null && (hop.status < 200 || hop.status >= 300);
          return (
            <li
              key={`${hop.attempt ?? index}-${hop.providerId ?? 'x'}`}
              className={cn(
                'flex flex-col gap-1.5 rounded-md border px-3 py-2',
                failed ? 'border-danger/40 bg-[color:var(--danger-soft)]' : 'border-border bg-surface-2',
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular text-[11px] leading-4 text-muted">
                  {t('trace.upstream.attempt', { n: hop.attempt ?? index + 1 })}
                </span>
                <span className="text-xs leading-5 text-text">{hop.provider ?? hop.providerId ?? '—'}</span>
                <ArrowRight size={12} aria-hidden="true" className="text-muted" />
                <span className="mono text-[11px] leading-4 text-muted">
                  {t('trace.upstream.credential')}: {hop.credential ?? hop.credentialId ?? '—'}
                </span>
                <ArrowRight size={12} aria-hidden="true" className="text-muted" />
                <span className="text-[11px] leading-4 text-muted">
                  {t('trace.upstream.egress')}:{' '}
                  {hop.egressNode ?? hop.egressNodeId ?? t('trace.upstream.direct')}
                </span>
                <span className="ml-auto flex items-center gap-1.5">
                  {hop.status !== null ? (
                    <Badge tone={statusTone(hop.status)} mono>
                      {hop.status}
                    </Badge>
                  ) : null}
                  {hop.latencyMs !== null ? (
                    <span className="tabular text-[11px] text-muted">{hop.latencyMs}ms</span>
                  ) : null}
                </span>
              </div>

              {hop.retryable !== null ? (
                <p className="text-[11px] leading-4 text-muted">
                  {t('trace.upstream.retryable')}:{' '}
                  {hop.retryable ? t('trace.upstream.retryableYes') : t('trace.upstream.retryableNo')}
                </p>
              ) : null}

              {hop.error ? (
                <div className="flex flex-col gap-0.5">
                  <p className="text-[11px] font-medium leading-4 text-text">{t('trace.upstream.error')}</p>
                  <p className="mono break-words text-[11px] leading-4 text-muted">
                    {String(hop.error.message ?? '')}
                  </p>
                  {typeof hop.error.type === 'string' ? (
                    <p className="text-[11px] leading-4 text-muted">
                      {t('trace.upstream.errorType')}: {hop.error.type}
                      {typeof hop.error.status === 'number' || typeof hop.error.status === 'string'
                        ? ` · ${String(hop.error.status)}`
                        : ''}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
