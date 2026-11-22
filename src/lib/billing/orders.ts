import { randomBytes } from 'node:crypto';
import { newId } from '@/lib/crypto';
import { execute, nullable, queryAll, queryOne, withTransaction } from '@/lib/db';
import { appendEvent } from './events';
import { BillingError, OrderStateError, badRequest } from './errors';
import type {
  OrderAction,
  OrderSnapshot,
  OrderStatus,
  PaymentOrder,
  PayType,
  ProviderId,
} from './types';

/** Order repository and the small state transitions (spec 5.2). Settlement lives in settle.ts. */

export interface OrderRow {
  id: string;
  out_trade_no: string;
  user_id: string;
  username_snapshot: string;
  plan_id: PaymentOrder['planId'];
  periods: number;
  action: OrderAction;
  list_cents: number;
  credit_cents: number;
  amount_cents: number;
  provider: ProviderId;
  pay_type: PayType;
  status: OrderStatus;
  trade_no: string | null;
  pay_url: string | null;
  qr_code_url: string | null;
  img_url: string | null;
  snapshot_json: string;
  failure_reason: string | null;
  last_queried_at: number | null;
  expires_at: number;
  paid_at: number | null;
  notified_at: number | null;
  fulfilled_at: number | null;
  refunded_at: number | null;
  created_at: number;
  updated_at: number;
}

const optionalNumber = (value: number | null): number | null =>
  value === null ? null : Number(value);

function parseSnapshot(json: string): OrderSnapshot {
  try {
    return JSON.parse(json) as OrderSnapshot;
  } catch {
    throw new Error('payment order snapshot is corrupt');
  }
}

export function toOrder(row: OrderRow): PaymentOrder {
  return {
    id: String(row.id),
    outTradeNo: String(row.out_trade_no),
    userId: String(row.user_id),
    usernameSnapshot: String(row.username_snapshot),
    planId: row.plan_id,
    periods: Number(row.periods),
    action: row.action,
    listCents: Number(row.list_cents),
    creditCents: Number(row.credit_cents),
    amountCents: Number(row.amount_cents),
    provider: row.provider,
    payType: row.pay_type,
    status: row.status,
    tradeNo: row.trade_no,
    payUrl: row.pay_url,
    qrCodeUrl: row.qr_code_url,
    imgUrl: row.img_url,
    snapshot: parseSnapshot(row.snapshot_json),
    failureReason: row.failure_reason,
    lastQueriedAt: optionalNumber(row.last_queried_at),
    expiresAt: Number(row.expires_at),
    paidAt: optionalNumber(row.paid_at),
    notifiedAt: optionalNumber(row.notified_at),
    fulfilledAt: optionalNumber(row.fulfilled_at),
    refundedAt: optionalNumber(row.refunded_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** One order by id (any owner). */
export function getOrder(id: string): PaymentOrder | null {
  const row = queryOne<OrderRow>('SELECT * FROM payment_orders WHERE id = ?', [id]);
  return row ? toOrder(row) : null;
}

/** An order by the merchant order number sent to ZPay. */
export function findOrderByOutTradeNo(outTradeNo: string): PaymentOrder | null {
  const row = queryOne<OrderRow>('SELECT * FROM payment_orders WHERE out_trade_no = ?', [
    outTradeNo,
  ]);
  return row ? toOrder(row) : null;
}

/** An order that belongs to `userId`; someone else's order reads as `null` (404). */
export function getOrderForUser(id: string, userId: string): PaymentOrder | null {
  const order = getOrder(id);
  return order && order.userId === userId ? order : null;
}

/** The user's single pending order, if any (B-11). */
export function findPendingOrder(userId: string): PaymentOrder | null {
  const row = queryOne<OrderRow>(
    "SELECT * FROM payment_orders WHERE user_id = ? AND status = 'pending'",
    [userId],
  );
  return row ? toOrder(row) : null;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** `AR` + UTC `YYYYMMDDHHmmss` + 8 base32 characters = 24 characters (ZPay allows 32). */
export function generateOutTradeNo(now: number): string {
  const stamp = new Date(now).toISOString().replace(/\D/g, '').slice(0, 14);
  const bytes = randomBytes(8);
  let suffix = '';
  for (const byte of bytes) suffix += BASE32[byte % 32];
  return `AR${stamp}${suffix}`;
}

export interface InsertOrderInput {
  userId: string;
  username: string;
  planId: PaymentOrder['planId'];
  periods: number;
  action: OrderAction;
  listCents: number;
  creditCents: number;
  amountCents: number;
  provider: ProviderId;
  payType: PayType;
  snapshot: OrderSnapshot;
  expiresAt: number;
}

/** Insert a `pending` order; retries the merchant number on the (rare) UNIQUE collision. */
export function insertPendingOrder(input: InsertOrderInput, now: number): PaymentOrder {
  const id = newId();
  for (let attempt = 0; ; attempt += 1) {
    const outTradeNo = generateOutTradeNo(now);
    try {
      execute(
        `INSERT INTO payment_orders
           (id, out_trade_no, user_id, username_snapshot, plan_id, periods, action, list_cents,
            credit_cents, amount_cents, provider, pay_type, status, snapshot_json, expires_at,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        [
          id,
          outTradeNo,
          input.userId,
          input.username,
          input.planId,
          input.periods,
          input.action,
          input.listCents,
          input.creditCents,
          input.amountCents,
          input.provider,
          input.payType,
          JSON.stringify(input.snapshot),
          input.expiresAt,
          now,
          now,
        ],
      );
      break;
    } catch (error) {
      const unique = error instanceof Error && /UNIQUE.*out_trade_no/i.test(error.message);
      if (!unique || attempt >= 2) throw error;
    }
  }
  const created = getOrder(id);
  if (!created) throw new Error('failed to persist the order');
  return created;
}

/**
 * Order flow budget per user per hour (spec 7.2). The limit protects the real gateway, so
 * the default mock mode gets a roomier budget: demos that pick and cancel plans repeatedly
 * must not look like a broken product (W2-8).
 */
export const ORDERS_PER_HOUR_REAL = 10;
export const ORDERS_PER_HOUR_MOCK = 30;
/** Old name, kept so existing references keep compiling. */
export const ORDERS_PER_HOUR = ORDERS_PER_HOUR_REAL;

/** 429 when the user created too many orders in the last hour. */
export function assertOrderRate(userId: string, now: number, provider: ProviderId = 'zpay'): void {
  const row = queryOne<{ n: number }>(
    'SELECT COUNT(*) AS n FROM payment_orders WHERE user_id = ? AND created_at >= ?',
    [userId, now - 3_600_000],
  );
  const limit = provider === 'mock' ? ORDERS_PER_HOUR_MOCK : ORDERS_PER_HOUR_REAL;
  if (row && Number(row.n) >= limit) {
    throw new BillingError('order_rate_limited', 'too many orders: try again later', 429);
  }
}

/** Cancel the user's pending order because a new one replaces it (inside a transaction). */
export function supersedePendingOrder(userId: string, now: number): void {
  const pending = findPendingOrder(userId);
  if (!pending) return;
  const changed = execute(
    "UPDATE payment_orders SET status = 'cancelled', updated_at = ? " +
      "WHERE id = ? AND status = 'pending'",
    [now, pending.id],
  ).changes;
  if (changed === 1) {
    appendEvent(
      {
        userId,
        kind: 'order_cancelled',
        orderId: pending.id,
        actor: `user:${userId}`,
        detail: 'superseded by a new order',
      },
      now,
    );
  }
}

/** Store the pay links on a still-pending order; `false` = it was superseded meanwhile. */
export function attachPayment(
  orderId: string,
  links: { payUrl?: string; qrCodeUrl?: string; imgUrl?: string; tradeNo?: string },
  now: number,
): boolean {
  return (
    execute(
      `UPDATE payment_orders
          SET pay_url = ?, qr_code_url = ?, img_url = ?, trade_no = COALESCE(?, trade_no),
              updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [
        nullable(links.payUrl),
        nullable(links.qrCodeUrl),
        nullable(links.imgUrl),
        nullable(links.tradeNo),
        now,
        orderId,
      ],
    ).changes === 1
  );
}

/** `pending` -> `failed` (conditional). Reasons are already scrubbed and capped at 200. */
export function failOrder(orderId: string, reason: string, now: number = Date.now()): boolean {
  const changed = execute(
    "UPDATE payment_orders SET status = 'failed', failure_reason = ?, updated_at = ? " +
      "WHERE id = ? AND status = 'pending'",
    [reason.slice(0, 200), now, orderId],
  ).changes;
  if (changed === 0) return false;
  const order = getOrder(orderId);
  appendEvent(
    {
      userId: order?.userId,
      kind: 'order_failed',
      orderId,
      actor: order?.provider === 'zpay' ? 'zpay' : `user:${order?.userId ?? 'unknown'}`,
      detail: reason,
    },
    now,
  );
  return true;
}

/** `pending` -> `expired` (conditional). */
export function expireOrder(orderId: string, now: number = Date.now()): boolean {
  const changed = execute(
    "UPDATE payment_orders SET status = 'expired', updated_at = ? " +
      "WHERE id = ? AND status = 'pending'",
    [now, orderId],
  ).changes;
  if (changed === 0) return false;
  const order = getOrder(orderId);
  appendEvent({ userId: order?.userId, kind: 'order_expired', orderId, actor: 'system' }, now);
  return true;
}

/**
 * The user cancels their own pending order.
 *
 * @throws BillingError `order_not_cancellable` (409) once the order is no longer pending.
 */
export function cancelOrder(order: PaymentOrder, now: number = Date.now()): PaymentOrder {
  const changed = execute(
    "UPDATE payment_orders SET status = 'cancelled', updated_at = ? " +
      "WHERE id = ? AND status = 'pending'",
    [now, order.id],
  ).changes;
  if (changed === 0) {
    throw new OrderStateError('order_not_cancellable', 'only a pending order can be cancelled');
  }
  appendEvent(
    {
      userId: order.userId,
      kind: 'order_cancelled',
      orderId: order.id,
      actor: `user:${order.userId}`,
    },
    now,
  );
  return getOrder(order.id) as PaymentOrder;
}

export interface RefundOptions {
  revokeSubscription?: boolean;
  note?: string;
}

/**
 * Record a refund (bookkeeping only: the money is returned in the ZPay dashboard).
 *
 * @throws BillingError `order_not_refundable` (409) unless the order is `paid`.
 */
export function markRefunded(
  orderId: string,
  options: RefundOptions,
  actorId: string,
  revoke: (userId: string, orderId: string) => boolean,
  now: number = Date.now(),
): PaymentOrder {
  return withTransaction(() => {
    const changed = execute(
      "UPDATE payment_orders SET status = 'refunded', refunded_at = ?, updated_at = ? " +
        "WHERE id = ? AND status = 'paid'",
      [now, now, orderId],
    ).changes;
    if (changed === 0) {
      throw new OrderStateError('order_not_refundable', 'only a paid order can be refunded');
    }
    const order = getOrder(orderId) as PaymentOrder;
    const revoked = options.revokeSubscription === true && revoke(order.userId, order.id);
    appendEvent(
      {
        userId: order.userId,
        kind: 'order_refunded',
        orderId,
        actor: `admin:${actorId}`,
        detail: [options.note, revoked ? 'subscription revoked' : null].filter(Boolean).join('; '),
      },
      now,
    );
    return order;
  });
}

export interface ListOrdersFilter {
  userId?: string;
  status?: string;
  provider?: string;
  q?: string;
  from?: number;
  to?: number;
  needsAttention?: boolean;
  limit?: number;
  cursor?: string | null;
}

export interface OrderPage {
  orders: PaymentOrder[];
  nextCursor: string | null;
}

const ORDER_STATUSES: readonly string[] = [
  'pending',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
];

/** Escape `%` `_` and the escape character so user text only ever matches literally. */
function likePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** Newest-first, keyset-paginated order search (member and admin lists share it). */
export function listOrders(filter: ListOrdersFilter = {}): OrderPage {
  const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit ?? 20)));
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.userId) {
    where.push('user_id = ?');
    params.push(filter.userId);
  }
  if (filter.status) {
    if (!ORDER_STATUSES.includes(filter.status)) {
      throw badRequest('invalid_request', 'unknown order status');
    }
    where.push('status = ?');
    params.push(filter.status);
  }
  if (filter.provider === 'mock' || filter.provider === 'zpay') {
    where.push('provider = ?');
    params.push(filter.provider);
  }
  if (filter.q) {
    where.push("(out_trade_no LIKE ? ESCAPE '\\' OR trade_no LIKE ? ESCAPE '\\')");
    params.push(likePrefix(filter.q), likePrefix(filter.q));
  }
  if (typeof filter.from === 'number') {
    where.push('created_at >= ?');
    params.push(filter.from);
  }
  if (typeof filter.to === 'number') {
    where.push('created_at <= ?');
    params.push(filter.to);
  }
  if (filter.needsAttention) where.push("status = 'paid' AND fulfilled_at IS NULL");
  const [at, id] = (filter.cursor ?? '').split('|');
  if (at && id && Number.isFinite(Number(at))) {
    where.push('(created_at < ? OR (created_at = ? AND id < ?))');
    params.push(Number(at), Number(at), id);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = queryAll<OrderRow>(
    `SELECT * FROM payment_orders ${clause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    orders: page.map(toOrder),
    nextCursor: rows.length > limit && last ? `${Number(last.created_at)}|${last.id}` : null,
  };
}

/** Orders whose `pending` window has run out (maintenance beat). */
export function listDuePendingOrders(now: number, limit: number): PaymentOrder[] {
  return queryAll<OrderRow>(
    "SELECT * FROM payment_orders WHERE status = 'pending' AND expires_at <= ? " +
      'ORDER BY expires_at ASC LIMIT ?',
    [now, limit],
  ).map(toOrder);
}

/** Pending ZPay orders worth an active status query (maintenance fallback). */
export function listQueryCandidates(now: number, limit: number): PaymentOrder[] {
  return queryAll<OrderRow>(
    `SELECT * FROM payment_orders
      WHERE provider = 'zpay' AND status = 'pending' AND created_at < ?
        AND (last_queried_at IS NULL OR last_queried_at < ?)
      ORDER BY COALESCE(last_queried_at, 0) ASC, created_at ASC LIMIT ?`,
    [now - 20_000, now - 15_000, limit],
  ).map(toOrder);
}

/**
 * Closed ZPay orders created at or after `since` that may still receive late money (W2-1).
 * Orders that already raised an `amount_mismatch` alert are left out so they are not asked
 * about again; the least recently queried come first so none starves.
 */
export function listLateSweepCandidates(since: number, limit: number): PaymentOrder[] {
  return queryAll<OrderRow>(
    `SELECT * FROM payment_orders o
      WHERE provider = 'zpay' AND status IN ('expired', 'cancelled') AND created_at >= ?
        AND NOT EXISTS (
          SELECT 1 FROM subscription_events e
           WHERE e.order_id = o.id AND e.kind = 'amount_mismatch')
      ORDER BY COALESCE(last_queried_at, 0) ASC LIMIT ?`,
    [since, limit],
  ).map(toOrder);
}

/** Record that an active query ran (throttle for polling and for the beat). */
export function touchQueried(orderId: string, now: number): void {
  execute('UPDATE payment_orders SET last_queried_at = ? WHERE id = ?', [now, orderId]);
}
