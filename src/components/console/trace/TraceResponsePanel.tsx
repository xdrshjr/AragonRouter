'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Badge } from '@/components/ui/Badge';
import { TraceBodyViewer } from '@/components/console/trace/TraceBodyViewer';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import type { TraceBodyText, TraceResponse } from '@/components/console/api';

/**
 * C-TRACE: the response tab (spec §8.2 response tab, AC-9).
 *
 * Two bodies can exist and they mean different things:
 *
 *  - `response` - the parsed final text of a completed answer;
 *  - `response_tail` - how far the parser got before the client hung up.
 *
 * They are never conflated: a tail is labelled as a tail and carries the sentence explaining
 * that it is not the whole text. Both are `TurnOutcome.textTail`, i.e. the answer as the
 * gateway parsed it, never the raw upstream bytes (spec RV-06) - and the panel says so.
 */

export interface TraceResponsePanelProps {
  response: TraceResponse;
  body: TraceBodyText | null;
  tail: TraceBodyText | null;
  loading: boolean;
  captureMode: 'meta' | 'full';
}

export function TraceResponsePanel({
  response,
  body,
  tail,
  loading,
  captureMode,
}: TraceResponsePanelProps): ReactNode {
  const { t } = useI18n();
  const shown = body ?? tail;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2">
        {response.stopReason ? (
          <Badge tone="neutral">
            {t('trace.response.stopReason')}: {response.stopReason}
          </Badge>
        ) : null}
        {response.tailChars > 0 ? (
          <span className="tabular text-[11px] leading-4 text-muted">
            {t('trace.response.chars', { count: response.tailChars })}
          </span>
        ) : null}
        {response.toolCalls > 0 ? (
          <Badge tone="neutral">
            {t('trace.response.toolCalls')}: {response.toolCalls}
          </Badge>
        ) : null}
        {response.complete === true ? <Badge tone="success">{t('trace.response.complete')}</Badge> : null}
        {response.aborted === true ? <Badge tone="warning">{t('trace.response.aborted')}</Badge> : null}
        {shown ? (
          <span className="tabular text-[11px] leading-4 text-muted">
            {t('trace.response.bytes', { count: shown.bytes })}
          </span>
        ) : null}
      </header>

      <p className="rounded-md border border-info/40 bg-[color:var(--info-soft)] px-3 py-2 text-[11px] leading-4 text-text">
        {t('trace.response.parsedHint')}
      </p>

      {captureMode === 'meta' ? <TraceEmptyState reason="meta_mode" /> : null}

      {body ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.response.full')}</h4>
          <TraceBodyViewer
            text={body.text}
            mime={body.mime}
            downloadName="response.txt"
            banner={
              body.truncated ? (
                <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-[11px] leading-4 text-text">
                  {t('trace.empty.truncatedHint')}
                  <span className="mono ml-2 break-all text-muted">
                    {t('trace.response.bytes', { count: body?.bytes ?? 0 })} · sha256 {body?.sha256 ?? ''}
                  </span>
                </p>
              ) : null
            }
          />
        </section>
      ) : null}

      {!body && tail ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.response.tail')}</h4>
          <TraceBodyViewer
            text={tail.text}
            mime={tail.mime}
            downloadName="response-tail.txt"
            banner={
              <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-[11px] leading-4 text-text">
                {t('trace.response.tailHint')}
              </p>
            }
          />
        </section>
      ) : null}

      {!body && !tail && !loading && captureMode === 'full' ? (

        response.complete === null ? (

          <TraceEmptyState reason="not_captured" hint={t('trace.response.notCaptured')} />

        ) : (

          <TraceEmptyState reason="no_bodies" hint={t('trace.response.none')} />

        )

      ) : null}
      {!body && !tail && loading ? <p className="text-xs text-muted">{t('trace.loading')}</p> : null}
    </div>
  );
}
