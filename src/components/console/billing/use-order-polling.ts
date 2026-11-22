'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TERMINAL_ORDER_STATUSES,
  getMyOrder,
  type OrderDetail,
  type OrderStatus,
} from '@/components/console/api';

/**
 * Keep one pending order fresh while the member pays it (spec 9.1, 5.10 B).
 *
 * The page asks `GET /api/me/orders/{id}` every 3 s - that read also makes the server query
 * the gateway when the callback is late - and gives up after 5 minutes, at which point the
 * dialog says "still nothing yet" and offers to keep waiting or look again later. The loop is
 * plain TypeScript with injectable timers so the timing is asserted exactly; the hook only
 * ties it to a component's lifetime (it is stopped on unmount, so a closed dialog never keeps
 * asking).
 */

/** Gap between two reads. */
export const ORDER_POLL_INTERVAL_MS = 3000;
/** How long one waiting round lasts before the dialog stops asking. */
export const ORDER_POLL_MAX_MS = 5 * 60 * 1000;
/** Consecutive failed reads after which the loop gives up. */
export const ORDER_POLL_MAX_FAILURES = 5;

/** A status no later read changes. */
export function isTerminalStatus(status: OrderStatus): boolean {
  return TERMINAL_ORDER_STATUSES.includes(status);
}

/** An answer no retry changes: the session is gone or the order is not the caller's. */
function isFatalStatus(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403 || status === 404;
}

/** The timer pair, injectable so a test drives time by hand. */
export interface PollTimers {
  set: (callback: () => void, delayMs: number) => unknown;
  clear: (handle: unknown) => void;
}

const BROWSER_TIMERS: PollTimers = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface OrderPollerOptions {
  fetchOrder: (signal: AbortSignal) => Promise<OrderDetail>;
  /** Every successful read, pending or not. */
  onDetail: (detail: OrderDetail) => void;
  /** The order left `pending`: the loop has stopped. */
  onSettled: (detail: OrderDetail) => void;
  /** Five minutes passed with the order still pending: the loop has stopped. */
  onTimeout: () => void;
  /** Reads kept failing (or the answer is final): the loop has stopped. */
  onGiveUp: (error: unknown) => void;
  timers?: PollTimers;
  now?: () => number;
}

export interface OrderPoller {
  start: () => void;
  stop: () => void;
}

/** Build the loop for one order. Nothing runs until `start()`. */
export function createOrderPoller(options: OrderPollerOptions): OrderPoller {
  const timers = options.timers ?? BROWSER_TIMERS;
  const now = options.now ?? Date.now;
  let isStopped = false;
  let failures = 0;
  let startedAt = 0;
  let timer: unknown = null;
  let controller: AbortController | null = null;

  const disarm = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const stop = (): void => {
    isStopped = true;
    disarm();
    controller?.abort();
  };

  const arm = (): void => {
    disarm();
    if (isStopped) return;
    timer = timers.set(() => {
      timer = null;
      void poll();
    }, ORDER_POLL_INTERVAL_MS);
  };

  const accept = (detail: OrderDetail): void => {
    failures = 0;
    options.onDetail(detail);
    if (isTerminalStatus(detail.order.status)) {
      stop();
      options.onSettled(detail);
      return;
    }
    if (now() - startedAt >= ORDER_POLL_MAX_MS) {
      stop();
      options.onTimeout();
      return;
    }
    arm();
  };

  const reject = (error: unknown): void => {
    failures += 1;
    if (isFatalStatus(error) || failures >= ORDER_POLL_MAX_FAILURES) {
      stop();
      options.onGiveUp(error);
      return;
    }
    if (now() - startedAt >= ORDER_POLL_MAX_MS) {
      stop();
      options.onTimeout();
      return;
    }
    arm();
  };

  async function poll(): Promise<void> {
    if (isStopped) return;
    const own = new AbortController();
    controller = own;
    try {
      const detail = await options.fetchOrder(own.signal);
      if (!isStopped && !own.signal.aborted) accept(detail);
    } catch (error) {
      if (!isStopped && !own.signal.aborted) reject(error);
    } finally {
      if (controller === own) controller = null;
    }
  }

  return {
    start: () => {
      startedAt = now();
      arm();
    },
    stop,
  };
}

export type PollingPhase = 'idle' | 'polling' | 'timeout' | 'gaveUp';

export interface UseOrderPollingOptions {
  /** The order to watch; polling runs only while `enabled` and it is a real order id. */
  orderId: string | null;
  enabled: boolean;
  onDetail: (detail: OrderDetail) => void;
  onSettled: (detail: OrderDetail) => void;
}

export interface OrderPollingState {
  phase: PollingPhase;
  /** Start another 5-minute round after a timeout or a give-up. */
  restart: () => void;
}

/**
 * Wire {@link createOrderPoller} to a component: a round starts when the order id appears,
 * ends on a result, a timeout or a failure, and is stopped when the component unmounts.
 */
export function useOrderPolling(options: UseOrderPollingOptions): OrderPollingState {
  const { orderId, enabled } = options;
  const [phase, setPhase] = useState<PollingPhase>('idle');
  const [round, setRound] = useState(0);
  const callbacks = useRef(options);
  callbacks.current = options;

  useEffect(() => {
    if (!enabled || orderId === null) {
      setPhase('idle');
      return;
    }
    setPhase('polling');
    const poller = createOrderPoller({
      fetchOrder: (signal) => getMyOrder(orderId, signal),
      onDetail: (detail) => {
        callbacks.current.onDetail(detail);
      },
      onSettled: (detail) => {
        setPhase('idle');
        callbacks.current.onSettled(detail);
      },
      onTimeout: () => {
        setPhase('timeout');
      },
      onGiveUp: () => {
        setPhase('gaveUp');
      },
    });
    poller.start();
    return () => {
      poller.stop();
    };
  }, [orderId, enabled, round]);

  const restart = useCallback(() => {
    setRound((current) => current + 1);
  }, []);

  return { phase, restart };
}
