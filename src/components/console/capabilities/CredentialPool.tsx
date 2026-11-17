'use client';

import type { ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import type { ProviderDto } from '@/components/console/capability-types';
import { testableCredentialIds } from '@/components/console/capabilities/capability-state';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import {
  AddCredentialsDialog,
  EditCredentialDialog,
} from '@/components/console/capabilities/CredentialFormDialog';
import {
  ClearFailedDialog,
  DeleteCredentialDialog,
} from '@/components/console/capabilities/CredentialDialogs';
import { CredentialBulkBar } from '@/components/console/capabilities/CredentialBulkBar';
import { CredentialFilterBar } from '@/components/console/capabilities/CredentialFilterBar';
import { CredentialTable } from '@/components/console/capabilities/CredentialTable';
import { PoolToolbar } from '@/components/console/capabilities/PoolToolbar';
import { TestResultCard } from '@/components/console/capabilities/TestResultCard';
import {
  usePoolController,
  type PoolController,
} from '@/components/console/capabilities/use-pool-controller';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CredentialPoolProps {
  provider: ProviderDto;
  /** Open the add dialog on mount: the next step after creating an upstream. */
  autoAdd?: boolean;
  /** Refetch the upstream and the capability matrix after the pool changed. */
  onPoolChanged: () => void;
  /** Open the live test of this upstream. */
  onLiveTest: () => void;
}

/** Filter chips, the toolbar, the latest single test and the bulk bar. */
function PoolTopBar({
  pool,
  onLiveTest,
}: {
  pool: PoolController;
  onLiveTest: () => void;
}): ReactNode {
  const { page, writes, batch, selection, dialog } = pool;
  return (
    <>
      <CredentialFilterBar
        summary={page.summary}
        filter={pool.filter}
        search={pool.search}
        onFilterChange={pool.setFilter}
        onSearchChange={pool.setSearch}
      />
      <PoolToolbar
        total={page.summary?.total ?? 0}
        failedCount={page.summary?.failed ?? 0}
        batch={batch.state}
        onAdd={() => {
          dialog.setDialog({ kind: 'add' });
        }}
        onTestAll={() => {
          void batch.start(testableCredentialIds(page.rows));
        }}
        onCancelTestAll={batch.cancel}
        onClearFailed={() => {
          dialog.setDialog({ kind: 'clearFailed' });
        }}
        onLiveTest={onLiveTest}
      />
      {writes.latest ? (
        <TestResultCard
          subject={writes.latest.credential.label}
          outcome={writes.latest.result.outcome}
          presetId={pool.provider.preset}
          latencyMs={writes.latest.result.latencyMs}
          nodeName={writes.latest.result.egressNodeName}
          reason={writes.latest.result.reason}
          onDismiss={writes.dismissLatest}
        />
      ) : null}
      <CredentialBulkBar
        count={selection.selected.size}
        isBusy={pool.deletes.isDeleting}
        onAction={(action) => {
          void pool.runBulk(action, [...selection.selected]);
        }}
        onDelete={() => {
          dialog.setDialog({ kind: 'deleteSelected' });
        }}
        onClear={selection.clear}
      />
    </>
  );
}

/** Loading, failure, the two empty states (each with its next step) or the table itself. */
function PoolContent({ pool, now }: { pool: PoolController; now: number }): ReactNode {
  const { t } = useI18n();
  const isNarrow = useCardLayout();
  const { page, writes, selection, dialog } = pool;
  if (page.isLoading) return <LoadingBlock label={t('capability.credential.loading')} />;
  if (page.error !== null) {
    return (
      <ErrorState
        compact
        title={t('capability.credential.loadFailed')}
        message={describeFailure(t, page.error, 'capability.error.load')}
        action={
          <Button size="sm" variant="secondary" onClick={page.refresh}>
            {t('capability.error.retry')}
          </Button>
        }
      />
    );
  }
  if (page.rows.length === 0) return <PoolEmpty pool={pool} />;
  return (
    <CredentialTable
      rows={page.rows}
      selected={selection.selected}
      pendingIds={writes.pendingIds}
      header={selection.header}
      now={now}
      narrow={isNarrow}
      onToggleAll={selection.toggleAll}
      onToggleSelected={selection.toggle}
      onToggleEnabled={(credential, isEnabled) => {
        void writes.setEnabled(credential, isEnabled);
      }}
      onTest={(credential) => {
        void writes.testOne(credential);
      }}
      onEdit={(credential) => {
        dialog.setDialog({ kind: 'edit', credential });
      }}
      onDelete={(credential) => {
        dialog.setDialog({ kind: 'delete', credential });
      }}
    />
  );
}

const EMPTY_COPY = {
  title: 'capability.credential.emptyTitle',
  body: 'capability.credential.emptyBody',
} as const;
const NO_MATCH_COPY = {
  title: 'capability.credential.noMatchTitle',
  body: 'capability.credential.noMatchBody',
} as const;

/** An empty pool says what to paste; an empty filter says how to get the keys back. */
function PoolEmpty({ pool }: { pool: PoolController }): ReactNode {
  const { t } = useI18n();
  const isPoolEmpty = (pool.page.summary?.total ?? 0) === 0;
  const copy = isPoolEmpty ? EMPTY_COPY : NO_MATCH_COPY;
  return (
    <EmptyState
      compact
      icon={<KeyRound size={18} />}
      title={t(copy.title)}
      description={t(copy.body)}
      action={
        isPoolEmpty ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              pool.dialog.setDialog({ kind: 'add' });
            }}
          >
            {t('capability.credential.emptyAction')}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              pool.setFilter('all');
              pool.setSearch('');
            }}
          >
            {t('capability.credential.resetFilter')}
          </Button>
        )
      }
    />
  );
}

/** The five dialogs a pool can open, each mounted here so it closes with the pool. */
function PoolDialogs({ pool }: { pool: PoolController }): ReactNode {
  const { t } = useI18n();
  const { dialog, page, selection, deletes } = pool;
  const open = dialog.dialog;
  return (
    <>
      <AddCredentialsDialog
        open={open?.kind === 'add'}
        providerId={pool.provider.id}
        onClose={dialog.close}
        onAdded={pool.handleChanged}
      />
      <EditCredentialDialog
        credential={open?.kind === 'edit' ? open.credential : null}
        providerId={pool.provider.id}
        onClose={dialog.close}
        onSaved={page.patchRow}
      />
      <DeleteCredentialDialog
        credential={open?.kind === 'delete' ? open.credential : null}
        isBusy={deletes.isDeleting}
        onConfirm={() => {
          if (open?.kind === 'delete') void deletes.deleteOne(open.credential);
        }}
        onCancel={dialog.close}
      />
      <ConfirmDialog
        open={open?.kind === 'deleteSelected'}
        title={t('capability.bulk.deleteTitle')}
        description={t('capability.bulk.deleteBody', { count: selection.selected.size })}
        confirmLabel={t('capability.bulk.deleteConfirm')}
        destructive
        busy={deletes.isDeleting}
        onConfirm={() => {
          void deletes.deleteSelected([...selection.selected]);
        }}
        onCancel={dialog.close}
      />
      <ClearFailedDialog
        open={open?.kind === 'clearFailed'}
        providerId={pool.provider.id}
        count={page.summary?.failed ?? 0}
        onClose={dialog.close}
        onChanged={pool.handleChanged}
      />
    </>
  );
}

/**
 * The credential pool of one upstream (spec 9.2): filter chips with counts and a search box,
 * the toolbar (add, test all, live test, clear failed), the bulk bar and the table.
 *
 * Every write answers with the row it changed and the table shows that row at once (lesson
 * L-14), the latest single test stays on screen as a result card, and the dialogs it opens
 * are mounted here so they close with the pool.
 */
export function CredentialPool({
  autoAdd = false,
  onLiveTest,
  ...rest
}: CredentialPoolProps): ReactNode {
  const now = useNow();
  const pool = usePoolController({ ...rest, autoAdd });
  return (
    <div className="space-y-3">
      <PoolTopBar pool={pool} onLiveTest={onLiveTest} />
      <PoolContent pool={pool} now={now} />
      <PoolDialogs pool={pool} />
    </div>
  );
}
