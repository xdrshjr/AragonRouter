import { execute, queryAll, queryOne, withTransaction } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { BillingError, badRequest, conflict } from './errors';
import { EXHAUSTED_FROM_WHERE, exhaustionParams } from './exhaustion';
import { appendEvent } from './events';
import { getOrder } from './orders';
import { getPlan } from './plans';
import { DAY_MS, isActiveSubscription, resetsAtOf, windowStartOf } from './pricing';
import { applySubscriptionChange, expireIfDue, getSubscription } from './subscriptions';
import { getUsage, resetUsage, type UsageCounters } from './usage';
import { isPlanId, type BillingPlan, type PlanId, type Subscription } from './types';

/** Administrator CRUD over subscriptions (spec 7.3) plus the member's own cancellation. */

const NOTE_MAX = 200;

export interface AdminSubscriptionRow {
  userId: string;
  username: string;
  displayName: string | null;
  role: string;
  accountStatus: string;
  planId: PlanId;
  status: 'active' | 'free' | 'expired';
  source: Subscription['source'] | null;
  periodStart: number | null;
  periodEnd: number | null;
  daysLeft: number | null;
  usage: { requests: number; tokens: number };
  limits: { requests: number; tokens: number; rpm: number; keys: number; mediaQuotaPct: number };
}

export function limitsOfPlan(plan: BillingPlan): AdminSubscriptionRow['limits'] {
  return {
    requests: plan.monthlyRequestLimit,
    tokens: plan.monthlyTokenLimit,
    rpm: plan.rpmLimit,
    keys: plan.maxActiveKeys,
    mediaQuotaPct: plan.mediaQuotaPct,
  };
}

interface UserListRow {
  id: string;
  username: string;
  display_name: string | null;
  role: string;
  status: string;
}

function daysLeftOf(sub: Subscription | null, now: number): number | null {
  if (!sub || sub.periodEnd === null) return null;
  return Math.max(0, Math.ceil((sub.periodEnd - now) / DAY_MS));
}

function sumTokens(usage: UsageCounters): number {
  return usage.inputTokens + usage.outputTokens;
}

/** One admin row for a user and their (raw) subscription row. */
export function buildAdminRow(
  user: UserListRow,
  sub: Subscription | null,
  now: number,
): AdminSubscriptionRow {
  const live = isActiveSubscription(sub, now);
  const planId: PlanId = sub ? sub.planId : 'free';
  const plan = getPlan(planId) ?? (getPlan('free') as BillingPlan);
  const usage = getUsage(user.id, windowStartOf(sub, now));
  const expired = sub !== null && sub.planId !== 'free' && !live;
  return {
    userId: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    accountStatus: user.status,
    planId,
    status: expired ? 'expired' : live ? 'active' : 'free',
    source: sub?.source ?? null,
    periodStart: sub?.periodStart ?? null,
    periodEnd: sub?.periodEnd ?? null,
    daysLeft: daysLeftOf(sub, now),
    usage: { requests: usage.requests, tokens: sumTokens(usage) },
    limits: limitsOfPlan(plan),
  };
}

function loadUser(userId: string): UserListRow {
  const row = queryOne<UserListRow>(
    'SELECT id, username, display_name, role, status FROM users WHERE id = ?',
    [userId],
  );
  if (!row) throw new BillingError('not_found', 'user not found', 404);
  return row;
}

/** The admin row for one user; an unknown user is a 404, a user without a row reads as free. */
export function getAdminSubscriptionRow(
  userId: string,
  now: number = Date.now(),
): AdminSubscriptionRow {
  const user = loadUser(userId);
  expireIfDue(userId, now);
  return buildAdminRow(user, getSubscription(userId), now);
}

function cleanNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw badRequest('invalid_request', 'note must be a string');
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (cleaned.length > NOTE_MAX)
    throw badRequest('invalid_request', `note is at most ${NOTE_MAX} characters`);
  return cleaned.length === 0 ? null : cleaned;
}

function requirePaidPlan(planId: unknown): BillingPlan {
  if (!isPlanId(planId) || planId === 'free') {
    throw badRequest('invalid_plan', 'planId must be a paid plan; use DELETE to return to free');
  }
  const plan = getPlan(planId);
  if (!plan) throw badRequest('invalid_plan', 'unknown plan');
  return plan;
}

function requireFuture(value: number, now: number, field: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value <= now) {
    throw badRequest('invalid_request', `${field} must be a timestamp in the future`);
  }
  return value;
}

export interface GrantInput {
  userId: unknown;
  planId: unknown;
  periodEnd: unknown;
  note?: unknown;
}

/**
 * Grant a subscription (no order, no price, PD-6).
 *
 * @throws BillingError `not_found` (404), `admin_not_billable` / `subscription_exists` (409),
 *   `invalid_plan` / `invalid_request` (400).
 */
export function grantSubscription(
  input: GrantInput,
  actorId: string,
  now: number = Date.now(),
): AdminSubscriptionRow {
  if (typeof input.userId !== 'string') throw badRequest('invalid_request', 'userId is required');
  const user = getUserById(input.userId);
  if (!user) throw new BillingError('not_found', 'user not found', 404);
  if (user.role === 'admin') {
    throw conflict('admin_not_billable', 'administrators do not need a subscription');
  }
  const plan = requirePaidPlan(input.planId);
  const periodEnd =
    input.periodEnd === null || input.periodEnd === undefined
      ? null
      : requireFuture(input.periodEnd as number, now, 'periodEnd');
  const note = cleanNote(input.note);
  expireIfDue(user.id, now);
  if (getSubscription(user.id)) {
    throw conflict('subscription_exists', 'the user already has a subscription; use PATCH');
  }
  applySubscriptionChange(
    {
      userId: user.id,
      next: {
        planId: plan.id,
        source: 'admin',
        periodStart: now,
        periodEnd,
        pricePaidCents: 0,
        note,
      },
      event: 'admin_grant',
      actor: `admin:${actorId}`,
      detail: note,
    },
    now,
  );
  return getAdminSubscriptionRow(user.id, now);
}

export interface UpdateInput {
  planId?: unknown;
  periodEnd?: unknown;
  extendDays?: unknown;
  resetUsage?: unknown;
  note?: unknown;
  resolveOrderId?: unknown;
}

interface Plan {
  next: Subscription;
  changes: string[];
}

function planUpdate(current: Subscription, input: UpdateInput, now: number): Plan {
  if (input.periodEnd !== undefined && input.extendDays !== undefined) {
    throw badRequest('invalid_request', 'periodEnd and extendDays are mutually exclusive');
  }
  const next: Subscription = { ...current };
  const changes: string[] = [];
  if (input.planId !== undefined) {
    const plan = requirePaidPlan(input.planId);
    if (plan.id !== current.planId) {
      Object.assign(next, {
        planId: plan.id,
        periodStart: now,
        pricePaidCents: 0,
        source: 'admin',
      });
      changes.push(`plan ${current.planId}->${plan.id}`);
    }
  }
  if (input.periodEnd !== undefined) {
    next.periodEnd =
      input.periodEnd === null ? null : requireFuture(input.periodEnd as number, now, 'periodEnd');
    changes.push('periodEnd');
  }
  if (input.extendDays !== undefined) {
    const days = input.extendDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < -3650 || days > 3650) {
      throw badRequest('invalid_request', 'extendDays must be an integer between -3650 and 3650');
    }
    if (current.periodEnd === null) {
      throw badRequest('invalid_request', 'a permanent subscription has no end to extend');
    }
    next.periodEnd = requireFuture(current.periodEnd + days * DAY_MS, now, 'the new period end');
    changes.push(`extend ${days}d`);
  }
  if (input.note !== undefined) {
    next.note = cleanNote(input.note);
    changes.push('note');
  }
  return { next, changes };
}

function resolveAttention(orderId: unknown, userId: string, now: number): string {
  const order = typeof orderId === 'string' ? getOrder(orderId) : null;
  if (!order || order.userId !== userId || order.status !== 'paid' || order.fulfilledAt !== null) {
    throw conflict('order_not_pending_attention', 'that order is not waiting for manual handling');
  }
  execute('UPDATE payment_orders SET fulfilled_at = ?, updated_at = ? WHERE id = ?', [
    now,
    now,
    order.id,
  ]);
  appendEvent({ userId, kind: 'fulfillment_resolved', orderId: order.id, actor: 'system' }, now);
  return order.id;
}

/**
 * Change a subscription: plan, end date, extension, note, usage reset, or hand-resolving a
 * paid order that fulfilment skipped (5.3.1).
 *
 * @throws BillingError `not_found` (404: no user, or no row), `invalid_request` /
 *   `invalid_plan` (400), `order_not_pending_attention` (409).
 */
export function updateSubscription(
  userId: string,
  input: UpdateInput,
  actorId: string,
  now: number = Date.now(),
): AdminSubscriptionRow {
  loadUser(userId);
  return withTransaction(() => {
    expireIfDue(userId, now);
    const current = getSubscription(userId);
    if (!current)
      throw new BillingError('not_found', 'the user has no subscription; use POST', 404);
    const { next, changes } = planUpdate(current, input, now);
    if (input.resolveOrderId !== undefined) {
      changes.push(`resolved order ${resolveAttention(input.resolveOrderId, userId, now)}`);
    }
    if (changes.some((change) => change !== 'note') || next.note !== current.note) {
      applySubscriptionChange(
        {
          userId,
          next: {
            planId: next.planId,
            source: next.source,
            periodStart: next.periodStart,
            periodEnd: next.periodEnd,
            pricePaidCents: next.pricePaidCents,
            lastOrderId: next.lastOrderId,
            note: next.note,
          },
          event: 'admin_update',
          actor: `admin:${actorId}`,
          detail: changes.join(', '),
        },
        now,
      );
    }
    if (input.resetUsage === true) {
      resetUsage(userId, windowStartOf(getSubscription(userId), now), now);
      appendEvent(
        { userId, kind: 'admin_update', actor: `admin:${actorId}`, detail: 'usage reset' },
        now,
      );
    }
    return getAdminSubscriptionRow(userId, now);
  });
}

/** Remove a subscription (no refund, orders untouched). @throws `no_subscription` (404). */
export function revokeSubscription(
  userId: string,
  actorId: string,
  now: number = Date.now(),
): void {
  loadUser(userId);
  const current = getSubscription(userId);
  if (!current) throw new BillingError('no_subscription', 'the user has no subscription', 404);
  applySubscriptionChange(
    {
      userId,
      next: null,
      event: 'admin_revoke',
      actor: `admin:${actorId}`,
      detail: `was ${current.planId}`,
    },
    now,
  );
}

/** The member abandons the rest of their paid period (no refund). @throws `nothing_to_cancel`. */
export function cancelOwnSubscription(userId: string, now: number = Date.now()): void {
  expireIfDue(userId, now);
  const current = getSubscription(userId);
  if (!current || !isActiveSubscription(current, now)) {
    throw conflict('nothing_to_cancel', 'there is no paid subscription to cancel');
  }
  applySubscriptionChange(
    {
      userId,
      next: null,
      event: 'canceled',
      actor: `user:${userId}`,
      detail: `was ${current.planId}`,
    },
    now,
  );
}

export interface ListSubscriptionsFilter {
  plan?: string;
  status?: string;
  q?: string;
  /** `exhausted` = members at or over a plan limit in their current window (RW2-1). */
  usage?: string;
  limit?: number;
  cursor?: string | null;
}

const STATUS_CLAUSES: Record<string, string> = {
  active: "s.plan_id != 'free' AND (s.period_end IS NULL OR s.period_end > @now)",
  free: "(s.user_id IS NULL OR s.plan_id = 'free')",
  expired: "s.plan_id != 'free' AND s.period_end IS NOT NULL AND s.period_end <= @now",
  expiring:
    "s.plan_id != 'free' AND s.period_end IS NOT NULL AND s.period_end > @now AND s.period_end <= @soon",
  permanent: "s.plan_id != 'free' AND s.period_end IS NULL",
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Users joined with their subscription row; cursor is the `(username_lower, id)` pair. */
export function listSubscriptions(
  filter: ListSubscriptionsFilter = {},
  now: number = Date.now(),
): { rows: AdminSubscriptionRow[]; nextCursor: string | null } {
  const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit ?? 25)));
  const where: string[] = [];
  const params: (string | number)[] = [];
  const bind = (clause: string): void => {
    let text = clause;
    text = text.replace(/@now/g, () => {
      params.push(now);
      return '?';
    });
    text = text.replace(/@soon/g, () => {
      params.push(now + 7 * DAY_MS);
      return '?';
    });
    where.push(text);
  };
  if (filter.plan) {
    if (!isPlanId(filter.plan)) throw badRequest('invalid_plan', 'unknown plan');
    where.push(
      filter.plan === 'free' ? "(s.user_id IS NULL OR s.plan_id = 'free')" : 's.plan_id = ?',
    );
    if (filter.plan !== 'free') params.push(filter.plan);
  }
  if (filter.status) {
    const clause = STATUS_CLAUSES[filter.status];
    if (!clause) throw badRequest('invalid_request', 'unknown status filter');
    bind(clause);
  }
  if (filter.usage) {
    if (filter.usage !== 'exhausted') throw badRequest('invalid_request', 'unknown usage filter');
    where.push(`u.id IN (SELECT u.id ${EXHAUSTED_FROM_WHERE})`);
    params.push(...exhaustionParams(now));
  }
  if (filter.q) {
    where.push("u.username_lower LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filter.q.toLowerCase())}%`);
  }
  const decoded = decodeCursor(filter.cursor);
  if (decoded) {
    where.push('(u.username_lower > ? OR (u.username_lower = ? AND u.id > ?))');
    params.push(decoded.name, decoded.name, decoded.id);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const users = queryAll<UserListRow & { username_lower: string }>(
    `SELECT u.id, u.username, u.username_lower, u.display_name, u.role, u.status
       FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
       ${clause} ORDER BY u.username_lower ASC, u.id ASC LIMIT ?`,
    [...params, limit + 1],
  );
  const page = users.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page.map((user) => buildAdminRow(user, getSubscription(user.id), now)),
    nextCursor: users.length > limit && last ? encodeCursor(last.username_lower, last.id) : null,
  };
}

function encodeCursor(name: string, id: string): string {
  return Buffer.from(JSON.stringify([name, id]), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): { name: string; id: string } | null {
  if (!cursor) return null;
  try {
    const [name, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [
      string,
      string,
    ];
    return typeof name === 'string' && typeof id === 'string' ? { name, id } : null;
  } catch {
    return null;
  }
}

/** Resets-at helper reused by views: when the user's metering window rolls over. */
export function windowResetOf(sub: Subscription | null, now: number): number {
  return resetsAtOf(sub, now);
}
