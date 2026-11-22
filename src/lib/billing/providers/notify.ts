import { appendEvent } from '../events';
import { readBillingConfig, readZPayCredentials, type ZPayCredentials } from '../config';
import { recordNotify } from '../health';
import { findOrderByOutTradeNo } from '../orders';
import { parseMoneyToCents } from '../pricing';
import { settleOrder, type SettleEvidence, type SettleResult } from '../settle';
import type { PaymentOrder } from '../types';
import { verifySign } from './sign';
import { createZPayProvider } from './zpay';
import type { ProviderOrderState } from './types';

/**
 * The ZPay asynchronous notification, as a pure orchestration over injectable steps (spec
 * 5.8.2). The route only extracts query parameters and wraps the answer as `text/plain`.
 */

export const MAX_NOTIFY_PARAMS = 30;
export const MAX_NOTIFY_VALUE_LENGTH = 512;
export const NOTIFY_QUERY_TIMEOUT_MS = 3_000;

export interface NotifyDeps {
  credentials(): ZPayCredentials | null;
  verifyWithQuery(): boolean;
  findOrder(outTradeNo: string): PaymentOrder | null;
  query(credentials: ZPayCredentials, outTradeNo: string): Promise<ProviderOrderState>;
  settle(orderId: string, evidence: SettleEvidence): SettleResult;
  recordMismatch(order: PaymentOrder, detail: string): void;
}

export function defaultNotifyDeps(): NotifyDeps {
  return {
    credentials: readZPayCredentials,
    verifyWithQuery: () => readBillingConfig().zpay.verifyWithQuery,
    findOrder: findOrderByOutTradeNo,
    query: (credentials, outTradeNo) =>
      createZPayProvider(credentials).queryOrder(outTradeNo, {
        timeoutMs: NOTIFY_QUERY_TIMEOUT_MS,
      }),
    settle: (orderId, evidence) => settleOrder(orderId, evidence),
    recordMismatch: (order, detail) => {
      appendEvent({
        userId: order.userId,
        kind: 'amount_mismatch',
        orderId: order.id,
        actor: 'zpay',
        detail,
      });
    },
  };
}

export interface NotifyAnswer {
  body: 'success' | 'fail';
}

const FAIL: NotifyAnswer = { body: 'fail' };
const SUCCESS: NotifyAnswer = { body: 'success' };

function paramsWithinLimits(params: Record<string, string>): boolean {
  const names = Object.keys(params);
  return (
    names.length <= MAX_NOTIFY_PARAMS &&
    names.every((name) => (params[name]?.length ?? 0) <= MAX_NOTIFY_VALUE_LENGTH)
  );
}

/** Step 9: confirm with ZPay that the order is paid and the amount matches. */
async function confirmedByQuery(
  deps: NotifyDeps,
  credentials: ZPayCredentials,
  order: PaymentOrder,
): Promise<boolean> {
  if (!deps.verifyWithQuery()) return true;
  try {
    const state = await deps.query(credentials, order.outTradeNo);
    return state.paid && state.amountCents === order.amountCents;
  } catch {
    return false;
  }
}

/**
 * Run the ten-step flow. `success` is returned only once the notification is fully handled
 * (or deliberately ignored); anything doubtful answers `fail` so ZPay retries later.
 */
export async function handleZPayNotify(
  params: Record<string, string>,
  deps: NotifyDeps = defaultNotifyDeps(),
): Promise<NotifyAnswer> {
  if (!paramsWithinLimits(params)) return FAIL; // 1
  const credentials = deps.credentials(); // 2: credentials only, never the current mode (RV-2)
  if (!credentials) return FAIL;
  if (!verifySign(params, credentials.key)) return FAIL; // 3: before any database access (B-5)
  recordNotify(); // a verified callback proves the notify URL is reachable from ZPay
  if (params.pid !== credentials.pid) return FAIL; // 4
  if (params.trade_status !== 'TRADE_SUCCESS') return SUCCESS; // 5
  const order = deps.findOrder(params.out_trade_no ?? ''); // 6
  if (!order) {
    console.warn('[billing] notify for an unknown order number');
    return FAIL;
  }
  if (order.provider !== 'zpay') return FAIL; // 7
  if (parseMoneyToCents(params.money) !== order.amountCents) {
    // 8
    deps.recordMismatch(order, 'notified amount differs from the order amount');
    return FAIL;
  }
  if (!(await confirmedByQuery(deps, credentials, order))) return FAIL; // 9
  try {
    // 10
    deps.settle(order.id, { source: 'notify', actor: 'zpay', tradeNo: params.trade_no ?? null });
    return SUCCESS;
  } catch (error) {
    console.error(
      '[billing] settling a notified order failed:',
      error instanceof Error ? error.name : error,
    );
    return FAIL;
  }
}
