'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  createGuidance,
  deleteGuidance,
  getGuidanceList,
  updateGuidance,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import type {
  GuidanceInput,
  GuidanceItem,
  GuidanceList,
} from '@/components/console/intelligence/guidance-types';
import {
  fieldErrorOf,
  filterGuidance,
  type FieldError,
  type GuidanceFilter,
} from '@/components/console/intelligence/guidance-view';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useAdminQuery, type AdminQueryState } from '@/components/console/use-admin-query';

/** `null` = saved; a field error is shown inline by the drawer instead of as a toast. */
export type SaveOutcome = { ok: true } | { ok: false; error: FieldError };

export interface GuidanceController {
  query: AdminQueryState<GuidanceList>;
  items: GuidanceItem[];
  visible: GuidanceItem[];
  filter: GuidanceFilter;
  setFilter: (filter: GuidanceFilter) => void;
  /** Ids whose enabled switch is being written. */
  pending: ReadonlySet<string>;
  setEnabled: (item: GuidanceItem, enabled: boolean) => Promise<void>;
  save: (id: string | null, input: GuidanceInput) => Promise<SaveOutcome>;
  remove: (id: string) => Promise<boolean>;
  refresh: () => void;
}

/** The entries of the tab: the list query plus the writes that follow every edit. */
export function useGuidance(): GuidanceController {
  const query = useAdminQuery(getGuidanceList, []);
  useSessionExpiryRedirect(query.error);
  const toasts = useIntelligenceToasts();
  const [items, setItems] = useState<GuidanceItem[]>([]);
  const [filter, setFilter] = useState<GuidanceFilter>('all');
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (query.data) setItems(query.data.items);
  }, [query.data]);

  const { refresh } = query;
  const setEnabled = useCallback(
    async (item: GuidanceItem, enabled: boolean): Promise<void> => {
      setPending((current) => new Set(current).add(item.id));
      setItems((current) => current.map((row) => (row.id === item.id ? { ...row, enabled } : row)));
      try {
        const saved = await updateGuidance(item.id, { enabled });
        setItems((current) => current.map((row) => (row.id === saved.id ? saved : row)));
      } catch (cause) {
        setItems((current) => current.map((row) => (row.id === item.id ? item : row)));
        toasts.failure(cause, 'intelligence.guidance.toggleFailed');
      } finally {
        setPending((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
    },
    [toasts],
  );

  const save = useCallback(
    async (id: string | null, input: GuidanceInput): Promise<SaveOutcome> => {
      try {
        const saved = id === null ? await createGuidance(input) : await updateGuidance(id, input);
        const doneKey = id === null ? 'intelligence.guidance.created' : 'intelligence.guidance.updated';
        toasts.success(doneKey);
        refresh();
        setItems((current) => {
          if (id === null) return [...current, saved];
          return current.map((row) => (row.id === saved.id ? saved : row));
        });
        return { ok: true };
      } catch (cause) {
        const error = fieldErrorOf(cause);
        if (error.kind === 'other') toasts.failure(cause, 'intelligence.guidance.entrySaveFailed');
        return { ok: false, error };
      }
    },
    [refresh, toasts],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await deleteGuidance(id);
        toasts.success('intelligence.guidance.deleted');
        setItems((current) => current.filter((row) => row.id !== id));
        refresh();
        return true;
      } catch (cause) {
        toasts.failure(cause, 'intelligence.guidance.deleteFailed');
        return false;
      }
    },
    [refresh, toasts],
  );

  return {
    query,
    items,
    visible: filterGuidance(items, filter),
    filter,
    setFilter,
    pending,
    setEnabled,
    save,
    remove,
    refresh,
  };
}
