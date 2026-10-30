'use client';

import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Progress } from '@/components/ui/Progress';
import { Spinner } from '@/components/ui/Spinner';
import { SESSION_STOPPED_NOTE, TEST_MODE_LABELS } from '@/components/console/credential-copy';
import type { QueueView } from '@/components/console/providers/use-credential-test-queue';

export interface TestQueueBannerProps {
  view: QueueView;
  onCancel: () => void;
  onRetryFailed: () => void;
  onDismiss: () => void;
}

/** One-line description of how the run is going; also the screen-reader announcement. */
export function describeQueueProgress(view: QueueView): string {
  const { progress, summary } = view;
  const remaining = Math.max(0, progress.total - progress.done - (summary?.skippedIds.length ?? 0));
  const inconclusive = progress.inconclusive > 0 ? ` · Inconclusive ${progress.inconclusive}` : '';
  const skippedCount = summary?.skippedIds.length ?? 0;
  const skipped = skippedCount > 0 ? ` · Skipped ${skippedCount}` : '';
  const head = `OK ${progress.ok} · Failed ${progress.failed}${inconclusive}`;
  return `${head} · Remaining ${remaining}${skipped}`;
}

function headline(view: QueueView): string {
  const { progress, summary } = view;
  if (view.phase === 'running') return `Testing keys · ${progress.done} of ${progress.total}`;
  if (summary?.stoppedBySession) return 'Test run stopped';
  if (summary?.cancelled) return `Test run cancelled · ${progress.done} of ${progress.total} done`;
  return `Test run finished · ${progress.done} of ${progress.total} tested`;
}

function modeLabel(view: QueueView): string {
  const base = TEST_MODE_LABELS[view.mode];
  return view.mode === 'parallel' ? `${base} · ${view.concurrency} at a time` : base;
}

/** Cancel while running; Retest failed and Dismiss once the run has ended. */
function QueueActions(props: TestQueueBannerProps): ReactNode {
  const { view, onCancel, onRetryFailed, onDismiss } = props;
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
      <Button size="sm" variant="ghost" onClick={onDismiss}>
        Dismiss
      </Button>
    </>
  );
}

/**
 * Live status of a batch test: a progress bar, the running tallies and Cancel; once the
 * run ends, a summary with "Retest failed" and "Dismiss". `role="status"` + `aria-live`
 * make screen readers announce the progress without stealing focus.
 */
export function TestQueueBanner(props: TestQueueBannerProps): ReactNode {
  const { view } = props;
  const running = view.phase === 'running';
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-card border border-border bg-surface p-4 shadow-card"
    >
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
    </div>
  );
}
