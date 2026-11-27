'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Badge } from '@/components/ui/Badge';
import { TraceBodyViewer } from '@/components/console/trace/TraceBodyViewer';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import type { TraceBodyText, TraceInspector, TraceUsage } from '@/components/console/api';

/**
 * C-TRACE: the inspector tab (spec §8.2 inspector tab, AC-7).
 *
 * Until this layer existed, the fast model's prompt and reply were **not in the database at
 * all** (the fast path writes no `request_logs` row by design). This panel is therefore the
 * first place an administrator can read what the reviewing agent was asked and what it
 * answered - the two bodies the collector stores under `review_prompt` / `review_reply`.
 *
 * A review that did not run is stated, not left blank: "this request was not reviewed" is
 * information, and a silent gap is not.
 */

export interface TraceInspectorPanelProps {
  inspector: TraceInspector;
  usage: TraceUsage;
  prompt: TraceBodyText | null;
  reply: TraceBodyText | null;
  loading: boolean;
  captureMode: 'meta' | 'full';
}

/** Delivery -> catalogue key; an unknown code falls back to the raw string. */
const DELIVERY_KEYS = {
  delivered: 'trace.inspector.delivery.delivered',
  waiting: 'trace.inspector.delivery.waiting',
  undelivered: 'trace.inspector.delivery.undelivered',
  legacy: 'trace.inspector.delivery.legacy',
} as const;

export function TraceInspectorPanel({
  inspector,
  usage,
  prompt,
  reply,
  loading,
  captureMode,
}: TraceInspectorPanelProps): ReactNode {
  const { t } = useI18n();
  const review = inspector.review;

  const deliveryKey = review?.delivery
    ? DELIVERY_KEYS[review.delivery as keyof typeof DELIVERY_KEYS]
    : undefined;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium leading-5 text-text">{t('trace.inspector.review')}</span>
        {review?.delivery ? (
          <span className="text-[11px] leading-4 text-muted">{t('trace.inspector.delivery')}</span>
        ) : null}
        <Badge tone="neutral">
          {t('trace.inspector.fastCalls')}: {usage.fastCalls}
        </Badge>
        <Badge tone="neutral">
          {t('trace.inspector.fastTokens')}: {usage.fastTokens}
        </Badge>
        {review?.turn !== null && review?.turn !== undefined ? (
          <Badge tone="neutral">{t('trace.inspector.turn')}: {review.turn}</Badge>
        ) : null}
        {deliveryKey ? <Badge tone="brand">{t(deliveryKey)}</Badge> : null}
        {review?.maxChars !== null && review?.maxChars !== undefined ? (
          <span className="tabular text-[11px] leading-4 text-muted">
            {t('trace.inspector.maxChars')} {review.maxChars}
          </span>
        ) : null}
        {review?.adviceChars !== null && review?.adviceChars !== undefined ? (
          <span className="tabular text-[11px] leading-4 text-muted">
            {t('trace.inspector.adviceChars')} {review.adviceChars}
          </span>
        ) : null}
      </header>

      {captureMode === 'meta' ? <TraceEmptyState reason="meta_mode" /> : null}

      {!review ? <TraceEmptyState reason="no_review" /> : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.inspector.prompt')}</h4>
          {prompt ? (
            <TraceBodyViewer
              text={prompt.text}
              mime={prompt.mime}
              downloadName="review-prompt.json"
              actions={false}
            />
          ) : loading ? (
            <p className="text-xs text-muted">{t('trace.loading')}</p>
          ) : (
            <TraceEmptyState
              reason="no_bodies"
              hint={review ? t('trace.inspector.notCaptured') : undefined}
            />
          )}
        </section>

        <section className="flex min-w-0 flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.inspector.reply')}</h4>
          {reply ? (
            <TraceBodyViewer
              text={reply.text}
              mime={reply.mime}
              downloadName="review-reply.json"
              actions={false}
            />
          ) : loading ? (
            <p className="text-xs text-muted">{t('trace.loading')}</p>
          ) : (
            <TraceEmptyState reason="no_bodies" />
          )}
        </section>
      </div>

      <section className="flex flex-col gap-2">
        <h4 className="text-xs font-medium leading-5 text-text">{t('trace.inspector.triage')}</h4>
        {inspector.triage ? (
          <pre className="mono overflow-auto rounded-md border border-border bg-surface-2 p-3 text-[12px] leading-5 text-text">
            {JSON.stringify(inspector.triage, null, 2)}
          </pre>
        ) : (
          <TraceEmptyState reason="not_captured" hint={t('trace.inspector.triageNone')} />
        )}
      </section>
    </div>
  );
}
