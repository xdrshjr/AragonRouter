'use client';

import { useCallback, useState } from 'react';
import type { CredentialDto, ProviderDto } from '@/components/console/capability-types';
import type { CredentialFilter } from '@/components/console/capabilities/capability-state';
import { useBatchTest } from '@/components/console/capabilities/use-batch-test';
import {
  useBulkRunner,
  useCredentialPage,
  usePoolWrites,
  useRowSelection,
} from '@/components/console/capabilities/use-credential-pool';

/** The dialogs a pool can have open; at most one at a time. */
export type PoolDialog =
  | { kind: 'add' }
  | { kind: 'edit'; credential: CredentialDto }
  | { kind: 'delete'; credential: CredentialDto }
  | { kind: 'deleteSelected' }
  | { kind: 'clearFailed' };

export interface PoolControllerOptions {
  provider: ProviderDto;
  /** Open the add dialog on mount: the next step after creating an upstream. */
  autoAdd: boolean;
  /** Refetch the upstream and the capability matrix after the pool changed. */
  onPoolChanged: () => void;
}

/** The one open dialog (if any); it stacks on a drawer around the pool without clashing. */
function usePoolDialog(autoAdd: boolean) {
  const [dialog, setDialog] = useState<PoolDialog | null>(autoAdd ? { kind: 'add' } : null);
  const close = useCallback(() => {
    setDialog(null);
  }, []);
  return { dialog, setDialog, close };
}

/** The two confirmed deletes: one key, and every ticked key. */
function usePoolDeletes(
  remove: (credential: CredentialDto) => Promise<boolean>,
  deleteMany: (ids: string[]) => Promise<unknown>,
  onDone: () => void,
) {
  const [isDeleting, setIsDeleting] = useState(false);
  const deleteOne = useCallback(
    async (credential: CredentialDto): Promise<void> => {
      setIsDeleting(true);
      const isDeleted = await remove(credential);
      setIsDeleting(false);
      if (isDeleted) onDone();
    },
    [onDone, remove],
  );
  const deleteSelected = useCallback(
    async (ids: string[]): Promise<void> => {
      setIsDeleting(true);
      const result = await deleteMany(ids);
      setIsDeleting(false);
      if (result !== null) onDone();
    },
    [deleteMany, onDone],
  );
  return { isDeleting, deleteOne, deleteSelected };
}

/**
 * Everything the credential pool of one upstream is made of, in one object: the filter and
 * search, the paged rows, the row writes, "test all", the bulk runner, the selection, the one
 * open dialog and the deletes. The components only draw it.
 */
export function usePoolController(options: PoolControllerOptions) {
  const { provider, autoAdd, onPoolChanged } = options;
  const [filter, setFilter] = useState<CredentialFilter>('all');
  const [search, setSearch] = useState('');
  const dialog = usePoolDialog(autoAdd);
  const page = useCredentialPage(provider.id, { filter, search });
  const { refresh } = page;
  const handleChanged = useCallback(() => {
    refresh();
    onPoolChanged();
  }, [refresh, onPoolChanged]);
  const writes = usePoolWrites({
    providerId: provider.id,
    patchRow: page.patchRow,
    onChanged: handleChanged,
  });
  const batch = useBatchTest(provider.id, refresh);
  const runBulk = useBulkRunner(provider.id, handleChanged);
  const selection = useRowSelection(page.rows.map((row) => row.id));
  const { clear: clearSelection } = selection;
  const deleteMany = useCallback(
    async (ids: string[]) => {
      const result = await runBulk('delete', ids);
      if (result !== null) clearSelection();
      return result;
    },
    [clearSelection, runBulk],
  );
  const deletes = usePoolDeletes(writes.remove, deleteMany, dialog.close);

  return {
    provider,
    filter,
    setFilter,
    search,
    setSearch,
    dialog,
    page,
    handleChanged,
    writes,
    batch,
    runBulk,
    selection,
    deletes,
  };
}

export type PoolController = ReturnType<typeof usePoolController>;
