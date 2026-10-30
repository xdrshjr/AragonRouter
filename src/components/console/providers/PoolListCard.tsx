'use client';

import type { ReactNode } from 'react';
import { KeyRound, Plus, Search, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  EMPTY_POOL_DESCRIPTION,
  EMPTY_POOL_TITLE,
  LOAD_FAILURE_TITLE,
  NO_MATCH_DESCRIPTION,
  NO_MATCH_TITLE,
  describeShowing,
} from '@/components/console/credential-copy';
import { CredentialTable } from '@/components/console/providers/CredentialTable';
import { CredentialToolbar } from '@/components/console/providers/CredentialToolbar';
import { SelectionBar } from '@/components/console/providers/SelectionBar';
import { TestQueueBanner } from '@/components/console/providers/TestQueueBanner';
import {
  headerCheckboxState,
  shouldOfferSelectAllMatching,
} from '@/components/console/providers/pool-selection';
import type { PoolController } from '@/components/console/providers/use-pool-controller';
import type { KeyStrategy } from '@/components/console/types';

export interface PoolListCardProps {
  controller: PoolController;
  strategy: KeyStrategy;
}

export function EmptyPool({ controller }: { controller: PoolController }): ReactNode {
  return (
    <EmptyState
      icon={<KeyRound size={18} aria-hidden="true" />}
      title={EMPTY_POOL_TITLE}
      description={EMPTY_POOL_DESCRIPTION}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={controller.openCreate}
            leftIcon={<Plus size={14} aria-hidden="true" />}
          >
            Add a key
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={controller.openImport}
            leftIcon={<Upload size={13} aria-hidden="true" />}
          >
            Import a .txt
          </Button>
        </div>
      }
    />
  );
}

export function NoMatches({ onClear }: { onClear: () => void }): ReactNode {
  return (
    <EmptyState
      icon={<Search size={18} aria-hidden="true" />}
      title={NO_MATCH_TITLE}
      description={NO_MATCH_DESCRIPTION}
      action={
        <Button size="sm" variant="secondary" onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

function ListFooter({ controller }: { controller: PoolController }): ReactNode {
  const { pool } = controller;
  const { state } = pool;
  return (
    <div
      className={
        'flex flex-wrap items-center justify-between gap-2 ' +
        'border-t border-border px-4 py-3'
      }
    >
      <p className="text-[11px] leading-4 text-muted" aria-live="polite">
        {describeShowing(state.items.length, pool.total, state.nextCursor !== null)}
      </p>
      {state.errorMessage !== null && state.phase === 'ready' ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          Could not load more keys: {state.errorMessage}
        </p>
      ) : null}
      {state.nextCursor !== null ? (
        <Button
          variant="secondary"
          size="sm"
          loading={state.loadingMore}
          loadingLabel="Loading"
          onClick={() => {
            void pool.loadMore();
          }}
        >
          Load more
        </Button>
      ) : null}
    </div>
  );
}

export function PoolListBody({ controller, strategy }: PoolListCardProps): ReactNode {
  const { pool, queue, actions, runner } = controller;
  const { state } = pool;
  if (state.phase === 'loading') return <LoadingBlock label="Loading keys" />;
  // A 401 is answered by the shell (sign-in dialog); this panel shows nothing meanwhile.
  if (state.phase === 'error' && state.errorStatus === 401) return null;
  if (state.phase === 'error') {
    return (
      <div className="p-4">
        <ErrorState
          title={LOAD_FAILURE_TITLE}
          message={state.errorMessage ?? 'The key list could not be loaded.'}
          action={
            <Button size="sm" variant="secondary" onClick={pool.reload}>
              Try again
            </Button>
          }
        />
      </div>
    );
  }
  if (state.items.length === 0 && !state.refreshing) {
    if (pool.hasFilters) return <NoMatches onClear={pool.clearFilters} />;
    return <EmptyPool controller={controller} />;
  }
  return (
    <>
      <CredentialTable
        items={state.items}
        selected={pool.selected}
        activeStates={queue.activeStates}
        latestResults={queue.latestResults}
        pendingIds={actions.pendingIds}
        now={controller.now}
        showMakePrimary={strategy === 'failover'}
        refreshing={state.refreshing}
        header={headerCheckboxState(state.items, pool.selected)}
        onToggleAll={pool.toggleLoaded}
        onToggleSelected={pool.toggleOne}
        onToggleEnabled={actions.toggleEnabled}
        onTest={runner.testOne}
        onEdit={controller.openEdit}
        onMakePrimary={actions.makePrimary}
        onDelete={controller.requestDelete}
      />
      <ListFooter controller={controller} />
    </>
  );
}

/** The sticky bar for the chosen rows, wired to the controller. */
function PoolSelectionBar({ controller }: { controller: PoolController }): ReactNode {
  const { pool, actions, runner, queue } = controller;
  const { items, nextCursor } = pool.state;
  const selected = [...pool.selected];
  return (
    <SelectionBar
      count={selected.length}
      loadedCount={items.length}
      offerSelectAllMatching={shouldOfferSelectAllMatching(
        items,
        pool.selected,
        nextCursor !== null,
      )}
      matchingTotal={pool.total}
      collecting={controller.selectingAll}
      busy={actions.mutation.pending}
      testBusy={queue.view.phase === 'running' || runner.collecting !== null}
      concurrency={runner.concurrency}
      onConcurrencyChange={runner.setConcurrency}
      onSelectAllMatching={() => {
        void controller.selectAllMatching();
      }}
      onEnable={() => {
        void actions.runBulk('enable', selected);
      }}
      onDisable={controller.requestBulkDisable}
      onTest={runner.testSelected}
      onResetHealth={() => {
        void actions.runBulk('reset-health', selected);
      }}
      onDelete={controller.requestBulkDelete}
      onClear={pool.clearSelection}
    />
  );
}

/** Toolbar, selection bar, test banner and the list itself, in one card. */
export function PoolListCard({ controller, strategy }: PoolListCardProps): ReactNode {
  const { pool, queue, runner } = controller;
  const testBusy = queue.view.phase === 'running' || runner.collecting !== null;
  return (
    <div className="space-y-3">
      <CredentialToolbar
        searchInput={pool.searchInput}
        onSearchChange={pool.setSearchInput}
        status={pool.filters.status}
        onStatusChange={pool.setStatus}
        summary={pool.state.summary}
        onAdd={controller.openCreate}
        onImport={controller.openImport}
        onTestAll={(mode) => {
          void runner.testAll(mode);
        }}
        concurrency={runner.concurrency}
        onConcurrencyChange={runner.setConcurrency}
        testBusy={testBusy}
      />
      {pool.selected.size > 0 ? <PoolSelectionBar controller={controller} /> : null}
      {queue.view.phase !== 'idle' ? (
        <TestQueueBanner
          view={queue.view}
          onCancel={queue.cancel}
          onRetryFailed={runner.retryFailed}
          onDismiss={queue.dismiss}
        />
      ) : null}
      <Card flush className="overflow-hidden">
        <PoolListBody controller={controller} strategy={strategy} />
      </Card>
    </div>
  );
}
