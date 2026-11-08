'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RotateCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Progress } from '@/components/ui/Progress';
import { Spinner } from '@/components/ui/Spinner';
import {
  DELETE_FAILED_HINT,
  DELETE_FAILED_LABEL,
  SESSION_STOPPED_NOTE,
  TEST_MODE_LABELS,
  describeBatchOutcome,
} from '@/components/console/credential-copy';
import type { QueueView } from '@/components/console/providers/use-credential-test-queue';

export interface TestQueueBannerProps {
  view: QueueView;
  onCancel: () => void;
  onRetryFailed: () => void;
  onDismiss: () => void;
  /** One-click cleanup of the keys this run judged failed (not the untested ones). */
  onDeleteFailed: () => void;
  /** N of that button: `summary.decisiveFailedIds.length`. */
  deleteFailedCount: number;
}

/** One-line description of how the run is going; also the screen-reader announcement. */
export function describeQueueProgress(view: QueueView): string {
  const { progress, summary } = view;
  const remaining = Math.max(0, progress.total - progress.done - (summary?.skippedIds.length ?? 0));
  const inconclusive = progress.inconclusive > 0 ? ` · Inconclusive ${progress.inconclusive}` : '';
  const skippedCount = summary?.skippedIds.length ?? 0;
  const skipped = skippedCount > 0 ? ` · Skipped ${skippedCount}` : '';
  // A subset of `Failed`, spelled out because "no credit" is the only failure an operator
  // can fix by topping up.
  const noCredit = progress.noCredit > 0 ? ` · No credit ${progress.noCredit}` : '';
  const head = `OK ${progress.ok} · Failed ${progress.failed}${noCredit}${inconclusive}`;
  return `${head} · Remaining ${remaining}${skipped}`;
}

function headline(view: QueueView): string {
  const { progress, summary } = view;
  if (view.phase === 'running') return `Testing keys · ${progress.done} of ${progress.total}`;
  if (summary?.stoppedBySession) return 'Test run stopped';
  if (summary?.cancelled) return `Test run cancelled · ${progress.done} of ${progress.total} done`;
  return `Test run finished · ${progress.done} of ${progress.total} tested`;
}

/** Percentage of the run that is done, 0-100. */
export function queuePercent(view: QueueView): number {
  const { done, total } = view.progress;
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

/** Progress is announced again only after it moved this many percentage points. */
export const ANNOUNCE_STEP_PERCENT = 5;

/**
 * Whether a screen reader should hear the new state: the first one, the end of the run,
 * or progress of at least 5 points since the last announcement. A 600-key run would
 * otherwise speak 600 times.
 */
export function shouldAnnounceProgress(
  lastPercent: number | null,
  percent: number,
  terminal: boolean,
): boolean {
  if (lastPercent === null || terminal) return true;
  return Math.abs(percent - lastPercent) >= ANNOUNCE_STEP_PERCENT;
}

/** The sentence a screen reader hears; updated only when {@link shouldAnnounceProgress}. */
function useThrottledAnnouncement(view: QueueView): string {
  const text = `${headline(view)}. ${describeQueueProgress(view)}`;
  const [announced, setAnnounced] = useState(text);
  const last = useRef<number | null>(null);
  const percent = queuePercent(view);
  const terminal = view.phase !== 'running';
  useEffect(() => {
    if (!shouldAnnounceProgress(last.current, percent, terminal)) return;
    last.current = percent;
    setAnnounced(text);
  }, [percent, terminal, text]);
  return announced;
}

function modeLabel(view: QueueView): string {
  const base = TEST_MODE_LABELS[view.mode];
  return view.mode === 'parallel' ? `${base} · ${view.concurrency} at a time` : base;
}

/**
 * Cancel while running; Retest failed, Delete failed and Dismiss once the run has ended.
 *
 * The two counts come from different sets on purpose: every failure can be retried, but
 * only a key the probe actually judged can be deleted - a failure of our own request says
 * nothing about the key.
 */
function QueueActions(props: TestQueueBannerProps): ReactNode {
  const { view, onCancel, onRetryFailed, onDismiss, onDeleteFailed, deleteFailedCount } = props;
  const failedCount = view.summary?.failedIds.length ?? 0;
  if (view.phase === 'running') {
    return (
      <Button size="sm" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
    );
  }
  return (
    <>
      {failedCount > 0 ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={onRetryFailed}
          leftIcon={<RotateCw size={13} aria-hidden="true" />}
        >
          Retest failed ({failedCount})
        </Button>
      ) : null}
      {failedCount > 0 && deleteFailedCount > 0 ? (
        <Button
          size="sm"
          variant="danger"
          title={DELETE_FAILED_HINT}
          onClick={onDeleteFailed}
          leftIcon={<Trash2 size={13} aria-hidden="true" />}
        >
          {DELETE_FAILED_LABEL} ({deleteFailedCount})
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </>
  );
}

/**
 * Live status of a batch test: a progress bar, the running tallies and Cancel; once the
 * run ends, a summary with "Retest failed" and "Dismiss". A separate `role="status"`
 * region announces progress without stealing focus, but only every 5 percentage points
 * (and at the end), so a long run does not talk over the operator.
 */
export function TestQueueBanner(props: TestQueueBannerProps): ReactNode {
  const { view } = props;
  const running = view.phase === 'running';
  const announcement = useThrottledAnnouncement(view);
  return (
    <div className="rounded-card border border-border bg-surface p-4 shadow-card">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-text">
            {running ? <Spinner size={14} label={null} /> : null}
            {headline(view)}
          </p>
          <p className="mt-0.5 text-[11px] leading-4 text-muted">
            <span className="rounded border border-border-strong px-1 py-px">
              {modeLabel(view)}
            </span>{' '}
            <span className="tabular">{describeQueueProgress(view)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <QueueActions {...props} />
        </div>
      </div>
      <Progress
        className="mt-3"
        value={view.progress.done}
        max={Math.max(1, view.progress.total)}
        label="Key test progress"
        valueText={`${view.progress.done} of ${view.progress.total} keys tested`}
        tone={view.progress.failed > 0 && !running ? 'warning' : 'brand'}
      />
      {view.summary?.stoppedBySession ? (
        <p className="mt-2 text-xs leading-5 text-warning">{SESSION_STOPPED_NOTE}</p>
      ) : null}
      {view.summary && !running ? (
        <p className="mt-2 text-xs leading-5 text-muted">{describeBatchOutcome(view.summary)}</p>
      ) : null}
    </div>
  );
}
