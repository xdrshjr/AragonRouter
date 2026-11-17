'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  bulkCapabilityCredentials,
  deleteCapabilityCredential,
  listCapabilityCredentials,
  testCapabilityCredential,
  updateCapabilityCredential,
} from '@/components/console/api';
import type {
  BulkCredentialAction,
  BulkCredentialResult,
  CredentialDto,
  ProbeResultDto,
} from '@/components/console/capability-types';
import { CAPABILITY_CREDENTIALS_MAX } from '@/components/console/capability-types';
import {
  toStatusFilter,
  type CredentialFilter,
} from '@/components/console/capabilities/capability-state';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';
import { usePendingIds } from '@/components/console/capabilities/use-pending-ids';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';

const SEARCH_DEBOUNCE_MS = 250;

/** `value`, but only after it has stopped changing for `delayMs` (the search box). */
function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

export interface PoolQuery {
  filter: CredentialFilter;
  search: string;
}

/**
 * One upstream's pool: the filtered rows plus the counters of the whole pool.
 *
 * The whole pool is requested in one page (it holds at most 500 keys), so "test all" and
 * select-all always see every row. A row the client just learned about from a write is shown
 * at once (`patchRow`) and the next fetch replaces it, which is what keeps a test result from
 * being thrown away (lesson L-14).
 */
export function useCredentialPage(providerId: string, query: PoolQuery) {
  const search = useDebounced(query.search.trim(), SEARCH_DEBOUNCE_MS);
  const status = toStatusFilter(query.filter);
  const loader = useCallback(
    (signal: AbortSignal) =>
      listCapabilityCredentials(
        providerId,
        { status, q: search, limit: CAPABILITY_CREDENTIALS_MAX },
        signal,
      ),
    [providerId, status, search],
  );
  const page = useAdminQuery(loader, [providerId, status, search]);
  const [fresh, setFresh] = useState<ReadonlyMap<string, CredentialDto>>(new Map());

  // A fetched page is the authority again: drop the copies learned from writes.
  useEffect(() => {
    setFresh(new Map());
  }, [page.data]);

  const rows = useMemo(
    () => (page.data?.data ?? []).map((row) => fresh.get(row.id) ?? row),
    [page.data, fresh],
  );
  const patchRow = useCallback((credential: CredentialDto) => {
    setFresh((current) => new Map(current).set(credential.id, credential));
  }, []);

  return {
    rows,
    total: page.data?.total ?? 0,
    summary: page.data?.summary ?? null,
    isLoading: page.loading,
    isFetching: page.fetching,
    error: page.error,
    refresh: page.refresh,
    patchRow,
  };
}

export type HeaderSelection = 'none' | 'some' | 'all';

/** The ticked rows; ids that left the list (filtered out, deleted) are dropped from it. */
export function useRowSelection(rowIds: readonly string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    setSelected((current) => {
      const kept = new Set(rowIds.filter((id) => current.has(id)));
      return kept.size === current.size ? current : kept;
    });
  }, [rowIds]);

  const toggle = useCallback((id: string, isSelected: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (isSelected) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const toggleAll = useCallback(
    (isSelected: boolean) => {
      setSelected(isSelected ? new Set(rowIds) : new Set());
    },
    [rowIds],
  );
  const clear = useCallback(() => {
    setSelected(new Set());
  }, []);

  let header: HeaderSelection = 'some';
  if (selected.size === 0) header = 'none';
  else if (selected.size === rowIds.length) header = 'all';
  return { selected, header, toggle, toggleAll, clear };
}

export interface PoolTestOutcome {
  credential: CredentialDto;
  result: ProbeResultDto;
}

export interface PoolWritesOptions {
  providerId: string;
  /** Swap a row for the copy a write answered with. */
  patchRow: (credential: CredentialDto) => void;
  /** Refetch the pool and the upstream's counters after a write. */
  onChanged: () => void;
}

type TrackFn = ReturnType<typeof usePendingIds>['track'];

/** Probe one key. The answer carries the refreshed row, shown before any refetch (L-14). */
function useTestOne(options: PoolWritesOptions, track: TrackFn) {
  const { providerId, patchRow, onChanged } = options;
  const reportFailure = useFailureToast();
  const [latest, setLatest] = useState<PoolTestOutcome | null>(null);
  const testOne = useCallback(
    (credential: CredentialDto) =>
      track(credential.id, async () => {
        try {
          const answer = await testCapabilityCredential(providerId, credential.id);
          patchRow(answer.credential);
          setLatest({ credential: answer.credential, result: answer.result });
          onChanged();
        } catch (cause) {
          reportFailure(cause, 'capability.credential.testFailed');
        }
      }),
    [onChanged, patchRow, providerId, reportFailure, track],
  );
  const dismissLatest = useCallback(() => {
    setLatest(null);
  }, []);
  return { latest, dismissLatest, testOne };
}

/** The key's own switch: the server's answer replaces the row, a failure toasts. */
function useSetEnabled(options: PoolWritesOptions, track: TrackFn) {
  const { providerId, patchRow, onChanged } = options;
  const reportFailure = useFailureToast();
  return useCallback(
    (credential: CredentialDto, isEnabled: boolean) =>
      track(credential.id, async () => {
        try {
          const saved = await updateCapabilityCredential(providerId, credential.id, {
            enabled: isEnabled,
          });
          patchRow(saved);
          onChanged();
        } catch (cause) {
          reportFailure(cause, 'capability.credential.updateFailed');
        }
      }),
    [onChanged, patchRow, providerId, reportFailure, track],
  );
}

/** Delete one key at once (there is no recycle bin); resolves whether it went through. */
function useRemove(options: PoolWritesOptions) {
  const { providerId, onChanged } = options;
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  return useCallback(
    async (credential: CredentialDto): Promise<boolean> => {
      try {
        await deleteCapabilityCredential(providerId, credential.id);
        const title = t('capability.credential.deleted', { label: credential.label });
        toast.push({ title, tone: 'success' });
        onChanged();
        return true;
      } catch (cause) {
        reportFailure(cause, 'capability.credential.deleteFailed');
        return false;
      }
    },
    [onChanged, providerId, reportFailure, t, toast],
  );
}

/** The single-row writes of the pool table, each with its own pending state and toast. */
export function usePoolWrites(options: PoolWritesOptions) {
  const pending = usePendingIds();
  const { latest, dismissLatest, testOne } = useTestOne(options, pending.track);
  const setEnabled = useSetEnabled(options, pending.track);
  const remove = useRemove(options);
  return { pendingIds: pending.ids, latest, dismissLatest, testOne, setEnabled, remove };
}

/**
 * Run a bulk action over ticked rows and report it. Resolves the server's counts, or `null`
 * when the request failed (the failure has already been toasted).
 */
export function useBulkRunner(providerId: string, onChanged: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  return useCallback(
    async (action: BulkCredentialAction, ids: string[]): Promise<BulkCredentialResult | null> => {
      try {
        const result = await bulkCapabilityCredentials(providerId, { action, ids });
        const title = t('capability.credential.bulkDone', {
          affected: result.affected,
          skipped: result.skipped,
        });
        toast.push({ title, tone: 'success' });
        onChanged();
        return result;
      } catch (cause) {
        reportFailure(cause, 'capability.credential.bulkFailed');
        return null;
      }
    },
    [onChanged, providerId, reportFailure, t, toast],
  );
}
