'use client';

import type { ReactNode } from 'react';
import { Eraser, FlaskConical, Plus, Rocket, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Progress } from '@/components/ui/Progress';
import type { BatchTestState } from '@/components/console/capabilities/use-batch-test';
import { useI18n } from '@/i18n/LocaleProvider';

export interface PoolToolbarProps {
  /** Keys in the pool; "test all" and "live test" need at least one. */
  total: number;
  /** Failed keys; "clear failed" only exists while there are some. */
  failedCount: number;
  batch: BatchTestState;
  onAdd: () => void;
  onTestAll: () => void;
  onCancelTestAll: () => void;
  onClearFailed: () => void;
  onLiveTest: () => void;
}

/** The bar and the count of a "test all" run in flight, with the button that stops it. */
function BatchProgress({
  batch,
  onCancel,
}: {
  batch: BatchTestState;
  onCancel: () => void;
}): ReactNode {
  const { t } = useI18n();
  const count = t('capability.credential.testAllCount', { done: batch.done, total: batch.total });
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <Progress
        className="flex-1"
        value={batch.done}
        max={Math.max(1, batch.total)}
        label={t('capability.credential.testAllProgress')}
        valueText={count}
      />
      <span className="tabular whitespace-nowrap text-xs text-muted">{count}</span>
      <Button
        size="sm"
        variant="ghost"
        leftIcon={<X size={12} aria-hidden="true" />}
        onClick={onCancel}
      >
        {t('capability.credential.testAllCancel')}
      </Button>
    </div>
  );
}

/**
 * The pool toolbar: add, test all, live test and, only while failed keys exist, clear failed.
 * While a "test all" run is going it also shows a progress bar with a Cancel button, so a long
 * run is visible and can be stopped between batches.
 */
export function PoolToolbar(props: PoolToolbarProps): ReactNode {
  const { t } = useI18n();
  const { total, failedCount, batch } = props;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus size={14} aria-hidden="true" />}
          onClick={props.onAdd}
        >
          {t('capability.credential.add')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={total === 0 || batch.isRunning}
          leftIcon={<FlaskConical size={13} aria-hidden="true" />}
          onClick={props.onTestAll}
        >
          {t('capability.credential.testAll')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={total === 0}
          leftIcon={<Rocket size={13} aria-hidden="true" />}
          onClick={props.onLiveTest}
        >
          {t('capability.credential.liveTest')}
        </Button>
        {failedCount > 0 ? (
          <Button
            variant="danger"
            size="sm"
            leftIcon={<Eraser size={13} aria-hidden="true" />}
            onClick={props.onClearFailed}
          >
            {t('capability.credential.clearFailed', { count: failedCount })}
          </Button>
        ) : null}
      </div>
      {batch.isRunning ? <BatchProgress batch={batch} onCancel={props.onCancelTestAll} /> : null}
    </div>
  );
}
