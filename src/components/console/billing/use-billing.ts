'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  MY_ORDERS_PAGE_SIZE,
  getMySubscription,
  listMyOrders,
  listPlanCards,
  type ApiError,
  type MySubscription,
  type OrderView,
  type PlanCard,
} from '@/components/console/api';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';

/**
 * Data hooks of the billing page and of the plan chip in the top bar.
 *
 * Everything that changes what the member has - a paid order, a cancelled subscription, a
 * cancelled order - ends in {@link emitBillingChanged}; every hook here listens for it, so the
 * page, its order history and the header chip refresh together without polling.
 */

/** The window event that says "the subscription or an order just changed". */
export const BILLING_CHANGED_EVENT = 'billing:changed';

/** Tell every mounted billing hook to read again. Safe on the server (it does nothing). */
export function emitBillingChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(BILLING_CHANGED_EVENT));
}

/** Call `refresh` whenever the billing state changes anywhere on the page. */
export function useBillingChanged(refresh: () => void): void {
  useEffect(() => {
    window.addEventListener(BILLING_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(BILLING_CHANGED_EVENT, refresh);
    };
  }, [refresh]);
}

export interface MySubscriptionState {
  subscription: MySubscription | null;
  /** True only for the first read, so a refresh never blanks the page. */
  loading: boolean;
  error: ApiError | null;
  refresh: () => void;
}

/**
 * The caller's subscription. `enabled=false` (a guest, an administrator) reads nothing at all:
 * an administrator is not billable and must not fire a member request on this page's behalf.
 */
export function useMySubscription(enabled: boolean): MySubscriptionState {
  const query = useAdminQuery<MySubscription | null>(
    (signal) => (enabled ? getMySubscription(signal) : Promise.resolve(null)),
    [enabled],
  );
  const { refresh } = query;
  useBillingChanged(refresh);
  return { subscription: query.data, loading: query.loading, error: query.error, refresh };
}

export interface BillingData extends MySubscriptionState {
  plans: PlanCard[] | null;
  plansError: ApiError | null;
  refreshAll: () => void;
}

/** The subscription together with the public plan catalog the grid renders. */
export function useBilling(enabled: boolean): BillingData {
  const mine = useMySubscription(enabled);
  const catalog = useAdminQuery<PlanCard[] | null>(
    (signal) => (enabled ? listPlanCards(signal) : Promise.resolve(null)),
    [enabled],
  );
  const refreshCatalog = catalog.refresh;
  const refreshMine = mine.refresh;
  const refreshAll = useCallback(() => {
    refreshMine();
    refreshCatalog();
  }, [refreshMine, refreshCatalog]);
  return {
    ...mine,
    loading: mine.loading || catalog.loading,
    plans: catalog.data,
    plansError: catalog.error,
    refreshAll,
  };
}

export interface OrderHistoryState {
  orders: OrderView[];
  loading: boolean;
  error: ApiError | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: ApiError | null;
  loadMore: () => void;
  refresh: () => void;
}

/** Append `incoming` to `existing`, skipping ids already on screen (a new order shifts pages). */
export function mergeOrders(
  existing: readonly OrderView[],
  incoming: readonly OrderView[],
): OrderView[] {
  const seen = new Set(existing.map((order) => order.id));
  return [...existing, ...incoming.filter((order) => !seen.has(order.id))];
}

/** The member's orders, first page on mount and on every billing change, then "load more". */
export function useOrderHistory(enabled: boolean): OrderHistoryState {
  const first = useAdminQuery(
    (signal) =>
      enabled
        ? listMyOrders({ limit: MY_ORDERS_PAGE_SIZE }, signal)
        : Promise.resolve({ orders: [], nextCursor: null }),
    [enabled],
  );
  const [more, setMore] = useState<{ orders: OrderView[]; cursor: string | null } | null>(null);
  const action = useAsyncAction();
  const { refresh } = first;
  useBillingChanged(refresh);
  useEffect(() => {
    setMore(null);
  }, [first.data]);

  const cursor = more === null ? (first.data?.nextCursor ?? null) : more.cursor;
  const { run } = action;
  const loadMore = useCallback(() => {
    if (cursor === null) return;
    void run(() => listMyOrders({ limit: MY_ORDERS_PAGE_SIZE, cursor })).then((page) => {
      if (page === null) return;
      setMore((current) => ({
        orders: mergeOrders(current?.orders ?? [], page.orders),
        cursor: page.nextCursor,
      }));
    });
  }, [cursor, run]);

  return {
    orders: mergeOrders(first.data?.orders ?? [], more?.orders ?? []),
    loading: first.loading,
    error: first.error,
    hasMore: cursor !== null,
    loadingMore: action.pending,
    loadMoreError: action.error,
    loadMore,
    refresh,
  };
}
