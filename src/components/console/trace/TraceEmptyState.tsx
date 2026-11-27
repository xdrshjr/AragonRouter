'use client';

import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * C-TRACE: the one way this drawer says "there is nothing here".
 *
 * The design's hard requirement (spec §8.3) is that an administrator can tell **"there is
 * nothing"** from **"nothing was recorded"** at a glance. A blank cell cannot say that, so
 * every absent piece of evidence renders through this component with its reason spelled out
 * and, where it helps, the sentence that explains what the administrator is missing.
 */

export type TraceEmptyReason =
  | 'not_captured'
  | 'meta_mode'
  | 'no_bodies'
  | 'truncated'
  | 'budget'
  | 'flush_failed'
  | 'not_injected'
  | 'no_review';

export interface TraceEmptyStateProps {
  reason: TraceEmptyReason;
  /** Extra sentence under the label; already translated by the caller. */
  hint?: string;
  className?: string;
}

/** Which catalogue string explains which reason. */
const LABEL_KEYS = {
  not_captured: 'trace.empty.notCaptured',
  meta_mode: 'trace.empty.metaMode',
  no_bodies: 'trace.empty.noBodies',
  truncated: 'trace.empty.truncated',
  budget: 'trace.empty.budget',
  flush_failed: 'trace.empty.flushFailed',
  not_injected: 'trace.rsi.none',
  no_review: 'trace.inspector.reviewNone',
} as const;

/** The default second line, used when the caller has nothing more specific to say. */
const HINT_KEYS = {
  not_captured: 'trace.empty.notCapturedHint',
  meta_mode: 'trace.mode.hint',
  no_bodies: 'trace.empty.notCapturedHint',
  truncated: 'trace.empty.truncatedHint',
  budget: 'trace.empty.notCapturedHint',
  flush_failed: 'trace.empty.flushFailedHint',
  not_injected: 'trace.rsi.noneHint',
  no_review: 'trace.inspector.skipped',
} as const;

/**
 * A muted status line, never a blank box.
 *
 * Deliberately not a `<td>`-style placeholder: it keeps its own icon and two lines of text so
 * it also reads correctly in a screen reader, which a dimmed empty div does not.
 */
export function TraceEmptyState({ reason, hint, className }: TraceEmptyStateProps): ReactNode {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-md border border-dashed border-border bg-surface-2/60 px-3 py-2.5',
        className,
      )}
    >
      <Inbox size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
      <div className="min-w-0">
        <p className="text-xs font-medium leading-5 text-muted">{t(LABEL_KEYS[reason])}</p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted">{hint ?? t(HINT_KEYS[reason])}</p>
      </div>
    </div>
  );
}
