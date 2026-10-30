'use client';

import type { ReactNode } from 'react';
import { Power, PowerOff, RotateCcw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { TestModeMenu } from '@/components/console/providers/TestModeMenu';
import { describeSelectedLoaded } from '@/components/console/credential-copy';
import type { QueueMode } from '@/components/console/credential-test-queue';

export interface SelectionBarProps {
  count: number;
  /** Loaded rows; used for the "all loaded keys are selected" banner. */
  loadedCount: number;
  /** Show the "select all N matching" offer. */
  offerSelectAllMatching: boolean;
  /** Matching keys when the counters know, else `null`. */
  matchingTotal: number | null;
  /** Running count while the whole view is being collected, else `null`. */
  collecting: number | null;
  busy: boolean;
  testBusy: boolean;
  concurrency: number;
  onConcurrencyChange: (value: number) => void;
  onSelectAllMatching: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onTest: (mode: QueueMode) => void;
  onResetHealth: () => void;
  onDelete: () => void;
  onClear: () => void;
}

function SelectAllOffer({
  loadedCount,
  matchingTotal,
  collecting,
  onSelectAllMatching,
}: Pick<
  SelectionBarProps,
  'loadedCount' | 'matchingTotal' | 'collecting' | 'onSelectAllMatching'
>): ReactNode {
  const noun = matchingTotal === null ? 'matching keys' : `${matchingTotal} matching keys`;
  return (
    <div
      className={
        'flex flex-wrap items-center gap-2 border-t border-border px-4 py-2 ' +
        'text-xs text-muted'
      }
    >
      <span>{describeSelectedLoaded(loadedCount)}</span>
      <Button
        variant="link"
        size="sm"
        onClick={onSelectAllMatching}
        loading={collecting !== null}
        loadingLabel={`Selecting ${collecting ?? 0} keys`}
      >
        Select all {noun}
      </Button>
    </div>
  );
}

/**
 * Sticky bar for the rows chosen with the checkboxes. It replaces the toolbar's actions
 * while a selection exists, so a bulk action is always one glance and one click away.
 */
export function SelectionBar(props: SelectionBarProps): ReactNode {
  const { count, busy } = props;
  return (
    <div
      role="region"
      aria-label="Selected keys"
      className="sticky top-16 z-20 rounded-card border border-brand/40 bg-surface shadow-pop"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <span className="tabular mr-1 text-sm font-medium text-text" aria-live="polite">
          {count} selected
        </span>
        <Button size="sm" variant="secondary" disabled={busy} onClick={props.onEnable}
          leftIcon={<Power size={13} aria-hidden="true" />}>
          Enable
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={props.onDisable}
          leftIcon={<PowerOff size={13} aria-hidden="true" />}>
          Disable
        </Button>
        <TestModeMenu
          label="Test selected"
          onRun={props.onTest}
          concurrency={props.concurrency}
          onConcurrencyChange={props.onConcurrencyChange}
          disabled={busy || props.testBusy}
        />
        <Button size="sm" variant="secondary" disabled={busy} onClick={props.onResetHealth}
          leftIcon={<RotateCcw size={13} aria-hidden="true" />}>
          Reset health
        </Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={props.onDelete}
          leftIcon={<Trash2 size={13} aria-hidden="true" />}>
          Delete
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={props.onClear}
          leftIcon={<X size={13} aria-hidden="true" />}>
          Clear selection
        </Button>
      </div>
      {props.offerSelectAllMatching ? (
        <SelectAllOffer
          loadedCount={props.loadedCount}
          matchingTotal={props.matchingTotal}
          collecting={props.collecting}
          onSelectAllMatching={props.onSelectAllMatching}
        />
      ) : null}
    </div>
  );
}
