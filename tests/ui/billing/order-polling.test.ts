/**
 * The payment page's poll loop (spec 9.1, 5.10 B): one read every 3 s, at most five minutes,
 * stops on a result, gives up on a final answer or repeated failure, and is cleaned up when the
 * dialog unmounts. Time is driven by hand with fake timers.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type OrderDetail, type OrderStatus } from '@/components/console/api';
import {
  ORDER_POLL_INTERVAL_MS,
  ORDER_POLL_MAX_FAILURES,
  ORDER_POLL_MAX_MS,
  createOrderPoller,
  isTerminalStatus,
  useOrderPolling,
} from '@/components/console/billing/use-order-polling';
import { installHeadlessDom, renderHeadless } from '../media/support/hook-host';
import { orderView } from './support/fixtures';

function detail(status: OrderStatus): OrderDetail {
  return { order: orderView({ status }), pay: { kind: 'mock' }, subscription: null };
}

interface Harness {
  fetchOrder: ReturnType<typeof vi.fn>;
  onDetail: ReturnType<typeof vi.fn>;
  onSettled: ReturnType<typeof vi.fn>;
  onTimeout: ReturnType<typeof vi.fn>;
  onGiveUp: ReturnType<typeof vi.fn>;
}

function harness(results: Array<OrderDetail | Error>): Harness {
  const queue = [...results];
  return {
    fetchOrder: vi.fn(async () => {
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next === undefined) throw new Error('no scripted result');
      if (next instanceof Error) throw next;
      return next;
    }),
    onDetail: vi.fn(),
    onSettled: vi.fn(),
    onTimeout: vi.fn(),
    onGiveUp: vi.fn(),
  };
}

function start(h: Harness): ReturnType<typeof createOrderPoller> {
  const poller = createOrderPoller(h);
  poller.start();
  return poller;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the schedule', () => {
  it('asks every 3 seconds, not before', async () => {
    expect(ORDER_POLL_INTERVAL_MS).toBe(3000);
    expect(ORDER_POLL_MAX_MS).toBe(5 * 60 * 1000);
    const h = harness([detail('pending')]);
    start(h);
    await vi.advanceTimersByTimeAsync(2999);
    expect(h.fetchOrder).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetchOrder).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.fetchOrder).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(9000);
    expect(h.fetchOrder).toHaveBeenCalledTimes(5);
    expect(h.onDetail).toHaveBeenCalledTimes(5);
    expect(h.onSettled).not.toHaveBeenCalled();
  });

  it('stops for good on the first settled status and reports it once', async () => {
    const h = harness([detail('pending'), detail('paid')]);
    start(h);
    await vi.advanceTimersByTimeAsync(6000);
    expect(h.onSettled).toHaveBeenCalledTimes(1);
    expect(h.onSettled.mock.calls[0]?.[0].order.status).toBe('paid');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchOrder).toHaveBeenCalledTimes(2);
  });

  it('treats every non-pending status as final', () => {
    for (const status of ['paid', 'failed', 'cancelled', 'expired', 'refunded'] as const) {
      expect(isTerminalStatus(status)).toBe(true);
    }
    expect(isTerminalStatus('pending')).toBe(false);
  });
});

describe('the five-minute ceiling', () => {
  it('stops after five minutes of "still pending" and says so instead of polling forever', async () => {
    const h = harness([detail('pending')]);
    start(h);
    await vi.advanceTimersByTimeAsync(ORDER_POLL_MAX_MS - 1);
    expect(h.onTimeout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.onTimeout).toHaveBeenCalledTimes(1);
    const reads = h.fetchOrder.mock.calls.length;
    expect(reads).toBe(ORDER_POLL_MAX_MS / ORDER_POLL_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchOrder).toHaveBeenCalledTimes(reads);
  });
});

describe('failures', () => {
  it('retries a transient failure and recovers', async () => {
    const h = harness([new ApiError('down', 0, 'network'), detail('paid')]);
    start(h);
    await vi.advanceTimersByTimeAsync(6000);
    expect(h.onGiveUp).not.toHaveBeenCalled();
    expect(h.onSettled).toHaveBeenCalledTimes(1);
  });

  it('gives up after five failed reads in a row', async () => {
    const h = harness([new ApiError('down', 0, 'network')]);
    start(h);
    await vi.advanceTimersByTimeAsync(ORDER_POLL_INTERVAL_MS * ORDER_POLL_MAX_FAILURES);
    expect(h.onGiveUp).toHaveBeenCalledTimes(1);
    expect(h.fetchOrder).toHaveBeenCalledTimes(ORDER_POLL_MAX_FAILURES);
  });

  it('gives up at once on a final answer: expired session, forbidden or not found', async () => {
    for (const status of [401, 403, 404]) {
      const h = harness([new ApiError('no', status)]);
      start(h);
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.onGiveUp, String(status)).toHaveBeenCalledTimes(1);
      expect(h.fetchOrder).toHaveBeenCalledTimes(1);
    }
  });
});

describe('stopping', () => {
  it('stop() cancels the next read and ignores one already in flight', async () => {
    const h = harness([detail('paid')]);
    const poller = start(h);
    await vi.advanceTimersByTimeAsync(1000);
    poller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.fetchOrder).not.toHaveBeenCalled();
    expect(h.onSettled).not.toHaveBeenCalled();
  });

  it('aborts the read in flight when stopped', async () => {
    let signal: AbortSignal | undefined;
    const h = harness([detail('pending')]);
    h.fetchOrder.mockImplementation((given: AbortSignal) => {
      signal = given;
      return new Promise<OrderDetail>(() => undefined);
    });
    const poller = start(h);
    await vi.advanceTimersByTimeAsync(3000);
    expect(signal?.aborted).toBe(false);
    poller.stop();
    expect(signal?.aborted).toBe(true);
  });
});

describe('useOrderPolling (a real React hook)', () => {
  const dispose = installHeadlessDom();

  afterAll(async () => {
    await (await dispose)();
  });

  /** Let React's own scheduler (not faked here) commit the effects of the last render. */
  async function flushReact(): Promise<void> {
    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  function useFakeClockOnly(): void {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  }

  it('stops asking as soon as the component unmounts', async () => {
    useFakeClockOnly();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { order: orderView(), pay: { kind: 'mock' } } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const host = renderHeadless(() =>
      useOrderPolling({
        orderId: 'order-1',
        enabled: true,
        onDetail: () => undefined,
        onSettled: () => undefined,
      }),
    );
    await flushReact();
    expect(host.current.phase).toBe('polling');
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    host.unmount();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('does nothing while there is no order to watch', async () => {
    useFakeClockOnly();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const host = renderHeadless(() =>
      useOrderPolling({
        orderId: null,
        enabled: true,
        onDetail: () => undefined,
        onSettled: () => undefined,
      }),
    );
    await flushReact();
    expect(host.current.phase).toBe('idle');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).not.toHaveBeenCalled();
    host.unmount();
    vi.unstubAllGlobals();
  });
});
