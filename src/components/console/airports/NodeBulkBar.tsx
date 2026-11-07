'use client';

import type { ReactNode } from 'react';
import { Loader2, Power, PowerOff, Trash2, X, Zap } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  describeNodeTestProgress, describeSelectAll, describeSelection,
} from '@/components/console/airports/airport-copy';

export interface NodeBulkBarProps {
  /** Ticked rows. */
  count: number;
  /** Rows on screen, i.e. what "select all" would tick right now. */
  loadedCount: number;
  /** Matching rows for the current filter; `null` when the count is not known yet. */
  matchingTotal: number | null;
  /** True when the selection already covers the whole filter (so nothing more to collect). */
  allMatchingSelected: boolean;
  /** True while the ids of the whole filter are being fetched. */
  collecting: boolean;
  /** True while one of the bulk actions is in flight. */
  busy: boolean;
  /** Set while the node scheduler runs: how far it got. */
  progress: { done: number; total: number } | null;
  onSelectAllLoaded: () => void;
  onSelectAllMatching: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onTest: () => void;
  onDelete: () => void;
  onCancelTest: () => void;
  onClear: () => void;
}

/** Cancel while the scheduler runs; the bulk actions are hidden instead of disabled. */
function BulkActions(props: NodeBulkBarProps): ReactNode {
  if (props.progress !== null) {
    return (
      <>
        <span className="flex items-center gap-2 text-xs text-muted" aria-live="polite">
          <Loader2 size={13} aria-hidden="true" className="animate-spin" />
          {describeNodeTestProgress(props.progress)}
        </span>
        <Button size="sm" variant="secondary" onClick={props.onCancelTest}>
          Cancel test
        </Button>
      </>
    );
  }
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={props.busy}
        onClick={props.onEnable}
        leftIcon={<Power size={13} aria-hidden="true" />}
      >
        Enable
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={props.busy}
        onClick={props.onDisable}
        leftIcon={<PowerOff size={13} aria-hidden="true" />}
      >
        Disable
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={props.busy}
        onClick={props.onTest}
        leftIcon={<Zap size={13} aria-hidden="true" />}
      >
        {`Test ${props.count}`}
      </Button>
      <Button
        size="sm"
        variant="danger"
        disabled={props.busy}
        onClick={props.onDelete}
        leftIcon={<Trash2 size={13} aria-hidden="true" />}
      >
        Delete
      </Button>
    </>
  );
}

/**
 * The selection bar of the node table.
 *
 * It appears only while something is ticked and states both numbers the operator needs to
 * trust it: how many rows are selected and how many the current filter matches. `Select all
 * M` collects the ids of the whole filter from `/nodes/ids`, so a bulk action can cover rows
 * that are not on screen - the same contract as `Select all N matching` in the key pool.
 */
export function NodeBulkBar(props: NodeBulkBarProps): ReactNode {
  const matching = props.matchingTotal;
  return (
    <div
      role="region"
      aria-label="Selected nodes"
      className="border-b border-border bg-surface-2 px-4 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular mr-1 text-sm font-medium text-text" aria-live="polite">
          {describeSelection(props.count)}
        </span>
        <BulkActions {...props} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {props.allMatchingSelected ? (
            <span className="text-[11px] leading-4 text-muted">
              Every matching node is selected, including those not on screen.
            </span>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={props.busy || props.loadedCount === props.count}
                onClick={props.onSelectAllLoaded}
              >
                {describeSelectAll(props.loadedCount, false)}
              </Button>
              <Button
                size="sm"
                variant="link"
                disabled={props.busy}
                loading={props.collecting}
                loadingLabel="Collecting ids"
                onClick={props.onSelectAllMatching}
              >
                {matching === null ? 'Select all matching nodes' : describeSelectAll(matching, false)}
                {matching === null ? '' : ' nodes'}
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={props.onClear}
            leftIcon={<X size={13} aria-hidden="true" />}
          >
            Clear
          </Button>
        </div>
      </div>
    </div>
  );
}
