'use client';

import { useState, type ReactNode } from 'react';
import type { BatchProbe } from '@/components/console/intelligence/use-batch-probe';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Progress } from '@/components/ui/Progress';
import { useI18n } from '@/i18n/LocaleProvider';

export interface BatchProbeBarProps {
  /** The enabled models a run would check (already capped). */
  candidates: readonly string[];
  batch: BatchProbe;
}

/** "Check enabled models": one confirmation, then a sequential run with progress and a stop. */
export function BatchProbeBar({ candidates, batch }: BatchProbeBarProps): ReactNode {
  const { t } = useI18n();
  const [isConfirming, setIsConfirming] = useState(false);
  const { progress } = batch;
  if (progress) {
    const label = t('intelligence.probe.batchLabel');
    return (
      <div
        role="group"
        aria-label={label}
        className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-2 px-3 py-2"
      >
        <div className="min-w-[200px] flex-1 space-y-1.5" aria-live="polite">
          <p className="tabular truncate text-xs text-text">
            {t('intelligence.probe.batchProgress', {
              done: progress.done,
              total: progress.total,
              model: progress.current ?? '',
            })}
          </p>
          <Progress value={progress.done} max={progress.total} label={label} />
        </div>
        <Button size="sm" variant="secondary" onClick={batch.cancel}>
          {t('intelligence.probe.batchCancel')}
        </Button>
      </div>
    );
  }
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={candidates.length === 0}
        onClick={() => {
          setIsConfirming(true);
        }}
      >
        {t('intelligence.probe.batchRun')}
      </Button>
      <Modal
        open={isConfirming}
        onClose={() => {
          setIsConfirming(false);
        }}
        title={t('intelligence.probe.batchRun')}
        description={t('intelligence.probe.batchConfirm', { count: candidates.length })}
        size="sm"
        footer={
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setIsConfirming(false);
              }}
            >
              {t('intelligence.probe.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setIsConfirming(false);
                batch.start(candidates);
              }}
            >
              {t('intelligence.probe.confirm')}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-5 text-muted">{t('intelligence.probe.confirmPool')}</p>
      </Modal>
    </>
  );
}
