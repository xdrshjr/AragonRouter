'use client';

import type { ReactNode, Ref } from 'react';
import { KeyRound, Plus, Search, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import {
  EMPTY_POOL_DESCRIPTION,
  EMPTY_POOL_TITLE,
  LOAD_FAILURE_TITLE,
  NO_MATCH_DESCRIPTION,
  NO_MATCH_TITLE,
  describeShowing,
} from '@/components/console/credential-copy';
import { NARROW_QUERY, useMediaQuery } from '@/components/console/use-media-query';
import { CredentialTable } from '@/components/console/providers/CredentialTable';
import { INITIAL_SORT } from '@/components/console/providers/credential-pool-state';
import { useCsvExport, useEventsExport } from '@/components/console/providers/use-csv-export';
import { CredentialToolbar } from '@/components/console/providers/CredentialToolbar';
import { SelectionBar } from '@/components/console/providers/SelectionBar';
import { TestQueueBanner } from '@/components/console/providers/TestQueueBanner';
import {
  headerCheckboxState,
  shouldOfferSelectAllMatching,
} from '@/components/console/providers/pool-selection';
import type { PoolController } from '@/components/console/providers/use-pool-controller';
import { CREDENTIAL_PAGE_SIZE, type KeyStrategy } from '@/components/console/types';

export interface PoolListCardProps {
  controller: PoolController;
  strategy: KeyStrategy;
  /** Focus target of the `/` shortcut. */
  searchRef?: Ref<HTMLInputElement>;
  onShowShortcuts?: () => void;
}

/** Rows shown while the first page loads: as many as will arrive, so nothing jumps. */
export function skeletonRowCount(total: number): number {
  return total > 0 ? Math.min(CREDENTIAL_PAGE_SIZE, total) : 8;
}

/** Placeholder rows for the first load. Divs, not a table: there is nothing to read yet. */
function PoolSkeleton({ rows }: { rows: number }): ReactNode {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading keys</span>
      <ul aria-hidden="true" className="divide-y divide-border">
        {Array.from({ length: rows }, (_unused, index) => (
          <li key={index} className="flex items-center gap-3 px-4 py-3">
            <span className="h-4 w-4 rounded bg-surface-2" />
            <span className="h-4 w-40 rounded bg-surface-2 motion-safe:animate-pulse" />
            <span className="h-4 w-24 rounded bg-surface-2 motion-safe:animate-pulse" />
            <span className="ml-auto h-4 w-32 rounded bg-surface-2 motion-safe:animate-pulse" />
          </li>
        ))}
      </ul>
    </div>
  );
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
        {describeShowing(
          state.items.length,
          pool.total,
          state.nextCursor !== null || state.hasMore,
        )}
      </p>
      {state.errorMessage !== null && state.phase === 'ready' ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          Could not load more keys: {state.errorMessage}
        </p>
      ) : null}
      {state.nextCursor !== null || state.hasMore ? (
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
  const narrow = useMediaQuery(NARROW_QUERY);
  if (state.phase === 'loading') {
    return <PoolSkeleton rows={skeletonRowCount(state.summary.total)} />;
  }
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
        writeErrors={actions.writeErrors}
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
        onOpen={controller.openDetails}
        sort={pool.sort ?? INITIAL_SORT}
        onSort={pool.setSort}
        narrow={narrow}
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
        nextCursor !== null || pool.state.hasMore,
      )}
      matchingTotal={pool.total}
      collecting={controller.selectingAll ? 0 : null}
      scopeActive={pool.matchScope !== null}
      onSetExpiry={controller.openExpiry}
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
export function PoolListCard({
  controller,
  strategy,
  searchRef,
  onShowShortcuts,
}: PoolListCardProps): ReactNode {
  const { pool, queue, runner } = controller;
  const testBusy = queue.view.phase === 'running' || runner.collecting !== null;
  const csv = useCsvExport(controller.providerId, pool.filters);
  const eventsCsv = useEventsExport(controller.providerId);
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
        searchRef={searchRef}
        sort={pool.sort}
        onSortChange={(key, order) => {
          pool.setSortTo(key, order);
        }}
        onExport={() => {
          void csv.exportCsv();
        }}
        exporting={csv.exporting}
        onExportEvents={() => {
          void eventsCsv.exportCsv();
        }}
        exportingEvents={eventsCsv.exporting}
        onShowShortcuts={onShowShortcuts}
        onDeleteFailed={() => {
          void controller.requestDeleteFailed('failed-filter');
        }}
        deleteFailedCount={pool.total}
      />
      {pool.selected.size > 0 ? <PoolSelectionBar controller={controller} /> : null}
      {queue.view.phase !== 'idle' ? (
        <TestQueueBanner
          view={queue.view}
          onCancel={queue.cancel}
          onRetryFailed={runner.retryFailed}
          onDeleteFailed={() => {
            void controller.requestDeleteFailed('failed-run');
          }}
          deleteFailedCount={controller.deletableFailedCount}
          onDismiss={queue.dismiss}
        />
      ) : null}
      <Card flush className="overflow-hidden">
        <PoolListBody controller={controller} strategy={strategy} />
      </Card>
    </div>
  );
}
