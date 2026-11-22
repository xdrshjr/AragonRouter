import { touchQueried } from './orders';
import { getProviderFor } from './providers';
import type { PaymentProvider } from './providers';
import type { PaymentOrder } from './types';

/**
 * Per-beat circuit breaker around the ZPay status query (spec 15.3 W2-2). A slow or dead
 * gateway used to hold one beat for ~17 minutes (70 serial 15 s queries). Now the first
 * failure, or running past the beat budget, makes every later question in the same beat an
 * instant "unknown" without a request. One breaker serves exactly one beat.
 *
 * B-13: "unknown" is neither "paid" nor "unpaid": the caller leaves the order as it is and the
 * next beat asks again. It never fulfils and never writes the order off.
 */

export const MAINTENANCE_QUERY_TIMEOUT_MS = 5_000;
export const BEAT_GATEWAY_BUDGET_MS = 20_000;

export type GatewayAnswer =
  | { state: 'paid'; tradeNo: string | null }
  | { state: 'mismatch'; gatewayCents: number | null }
  | { state: 'unpaid' }
  | { state: 'unknown' };

export interface GatewayBreaker {
  /**
   * Ask the gateway about one ZPay order. `touchAt` stamps `last_queried_at`, and only when a
   * request is really sent, so an order skipped by an open breaker is not pushed back.
   */
  ask(order: PaymentOrder, options?: { touchAt?: number }): Promise<GatewayAnswer>;
  readonly tripped: boolean;
}

export interface BreakerOptions {
  budgetMs?: number;
  timeoutMs?: number;
  clock?: () => number;
  /** Tests only; production resolves the (health-decorated) ZPay provider lazily. */
  gateway?: PaymentProvider;
}

const UNKNOWN: GatewayAnswer = { state: 'unknown' };

/** Reject after `ms` so a gateway that ignores its own timeout cannot hold the beat. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('gateway query timed out')), ms);
    timer.unref?.();
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export function createGatewayBreaker(options: BreakerOptions = {}): GatewayBreaker {
  const budgetMs = options.budgetMs ?? BEAT_GATEWAY_BUDGET_MS;
  const timeoutMs = options.timeoutMs ?? MAINTENANCE_QUERY_TIMEOUT_MS;
  const clock = options.clock ?? Date.now;
  const startedAt = clock();
  let open = false;

  async function ask(order: PaymentOrder, askOptions: { touchAt?: number } = {}) {
    if (order.provider !== 'zpay') return { state: 'unpaid' } as const;
    if (!open && clock() - startedAt > budgetMs) open = true;
    if (open) return UNKNOWN;
    if (askOptions.touchAt !== undefined) touchQueried(order.id, askOptions.touchAt);
    try {
      const gateway = options.gateway ?? getProviderFor('zpay');
      const state = await withDeadline(
        gateway.queryOrder(order.outTradeNo, { timeoutMs }),
        timeoutMs,
      );
      if (!state.paid) return { state: 'unpaid' } as const;
      if (state.amountCents !== order.amountCents) {
        return { state: 'mismatch', gatewayCents: state.amountCents ?? null } as const;
      }
      return { state: 'paid', tradeNo: state.tradeNo ?? null } as const;
    } catch {
      open = true;
      return UNKNOWN;
    }
  }

  return {
    ask,
    get tripped() {
      return open;
    },
  };
}
