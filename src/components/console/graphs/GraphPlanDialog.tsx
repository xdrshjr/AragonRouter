'use client';

import { useState, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { applyPlanJob, describeApiFailure, getPlanJob, planMyGraph } from '@/components/console/api';
import { useI18n } from '@/i18n/LocaleProvider';
import type { GraphDetailView, GraphPlanJobView } from '@/components/console/graphs/graph-types';

/** How often the dialog asks whether the draft is ready; the route answers 202 immediately. */
const POLL_MS = 1200;

export interface GraphPlanDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once the member accepts a draft: the editor opens the new graph. */
  onApplied: (graph: GraphDetailView) => void;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * The "draft with AI" dialog (spec GW item 73, §2.8).
 *
 * The member types a sentence, the route queues a job, and this dialog polls until the draft is
 * ready. Accepting it calls `apply`, which is the only verb that turns a validated draft into a
 * graph row - and even then it lands as a **draft**, so nothing starts injecting until the member
 * publishes it themselves.
 */
export function GraphPlanDialog({ open, onClose, onApplied }: GraphPlanDialogProps): ReactNode {
  const { t } = useI18n();
  const [intent, setIntent] = useState('');
  const [job, setJob] = useState<GraphPlanJobView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(): Promise<void> {
    if (intent.trim().length === 0) return;
    setBusy(true);
    setError(null);
    setJob(null);
    try {
      let current = await planMyGraph(intent.trim());
      setJob(current);
      // Bounded polling: a job that never finishes must not spin forever in a dialog.
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (current.status === 'succeeded' || current.status === 'failed' || current.status === 'cancelled') break;
        await wait(POLL_MS);
        current = await getPlanJob(current.jobId);
        setJob(current);
      }
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  async function apply(): Promise<void> {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const graph = await applyPlanJob(job.jobId);
      onApplied(graph);
      setIntent('');
      setJob(null);
    } catch (failure) {
      setError(describeApiFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  const ready = job?.status === 'succeeded' && job.draft !== null;
  const nodeCount = job?.draft?.nodes.length ?? 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('graph.plan.title')}
      description={t('graph.plan.body')}
      size="lg"
      busy={busy}
      error={error}
      footer={
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            {t('graph.action.cancel')}
          </Button>
          {ready ? (
            <Button variant="primary" size="sm" loading={busy} onClick={() => void apply()}>
              {t('graph.action.apply')}
            </Button>
          ) : (
            <Button variant="primary" size="sm" loading={busy} disabled={intent.trim().length === 0} onClick={() => void submit()}>
              <Sparkles className="size-4" aria-hidden />
              {t('graph.action.plan')}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('graph.field.intent')} hint={t('graph.field.intentPlaceholder')}>
          {(ids) => (
            <Textarea
              {...ids}
              rows={3}
              value={intent}
              maxLength={2000}
              onChange={(event) => setIntent(event.target.value)}
            />
          )}
        </Field>
        {job === null ? null : (
          <div className="flex flex-col gap-1 rounded border border-border-strong bg-surface-2 px-2.5 py-2">
            <span className="text-xs text-text">
              {job.status === 'failed'
                ? t('graph.plan.failed')
                : ready
                  ? t('graph.plan.succeeded')
                  : t('graph.plan.running')}
            </span>
            {ready ? (
              <span className="font-mono text-[11px] text-muted">
                {nodeCount} · {job.draft?.edges.length ?? 0}
              </span>
            ) : (
              <span className="text-[11px] text-muted">{t('graph.plan.hintRunning')}</span>
            )}
            {job.errorMessage === null ? null : <span className="text-[11px] text-muted">{job.errorMessage}</span>}
          </div>
        )}
      </div>
    </Modal>
  );
}
