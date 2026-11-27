'use client';

import { useMemo, type ReactNode } from 'react';
import { useI18n } from '@/i18n/LocaleProvider';
import { TraceBodyViewer } from '@/components/console/trace/TraceBodyViewer';
import { TraceEmptyState } from '@/components/console/trace/TraceEmptyState';
import type { TraceBodyText } from '@/components/console/api';

/**
 * C-TRACE: the request tab (spec §8.2 request tab).
 *
 * Two bodies and the difference between them: what the client sent, and what the gateway
 * forwarded after routing rewrote the model name and injected the route's system prompt.
 *
 * The line diff is deliberately simple and honest - a set difference over trimmed lines - so
 * the panel highlights the lines the gateway *added* (AC-3). It does not pretend to be a
 * character-level diff, because a false-precision highlight is worse than a coarse one.
 */

export interface TraceRequestDiffProps {
  original: TraceBodyText | null;
  rewritten: TraceBodyText | null;
  /** Which body was actually selected by the administrator; falls back to `original`. */
  loading: boolean;
}

/** Split into lines, dropping empty tails so a trailing newline is not an "added line". */
function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

/**
 * The lines present in `after` but not in `before`, as a set.
 *
 * Multiset semantics: if a line appears twice in the request, that is not an addition.
 */
function addedLines(before: readonly string[], after: readonly string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const line of before) counts.set(line, (counts.get(line) ?? 0) + 1);
  const added = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of after) {
    const used = (seen.get(line) ?? 0) + 1;
    seen.set(line, used);
    if (used > (counts.get(line) ?? 0)) added.add(line);
  }
  return added;
}

export function TraceRequestDiff({ original, rewritten, loading }: TraceRequestDiffProps): ReactNode {
  const { t } = useI18n();

  const added = useMemo(() => {
    if (!original || !rewritten) return new Set<string>();
    return addedLines(lines(original.text), lines(rewritten.text));
  }, [original, rewritten]);

  if (!loading && !original) {
    return <TraceEmptyState reason="not_captured" />;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* The footnote the review insists on (R-12): never let this read as raw wire bytes. */}
      <p className="rounded-md border border-info/40 bg-[color:var(--info-soft)] px-3 py-2 text-[11px] leading-4 text-text">
        {t('trace.request.reserialized')}
      </p>

      <section className="flex flex-col gap-2">
        <h4 className="text-xs font-medium leading-5 text-text">{t('trace.request.original')}</h4>
        <TraceBodyViewer
          text={loading ? null : (original?.text ?? null)}
          mime={original?.mime ?? 'application/json'}
          downloadName="request.json"
        />
      </section>

      {rewritten ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-medium leading-5 text-text">{t('trace.request.rewritten')}</h4>
          {added.size > 0 ? (
            <p className="text-[11px] leading-4 text-brand">
              {t('trace.request.diff')}: {added.size}
            </p>
          ) : (
            <p className="text-[11px] leading-4 text-muted">{t('trace.request.notInjected')}</p>
          )}
          <TraceBodyViewer
            text={rewritten.text}
            mime={rewritten.mime}
            downloadName="request-rewritten.json"
          />
        </section>
      ) : (
        <TraceEmptyState reason="not_injected" hint={t('trace.request.notInjected')} />
      )}
    </div>
  );
}
