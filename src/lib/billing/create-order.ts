import { withTransaction } from '@/lib/db';
import { readBillingConfig, buildNotifyUrl, computeMissing } from './config';
import { BillingError, BillingNotConfiguredError, PaymentGatewayError, badRequest } from './errors';
import { appendEvent } from './events';
import {
  assertOrderRate,
  attachPayment,
  failOrder,
  getOrder,
  insertPendingOrder,
  supersedePendingOrder,
} from './orders';
import { getPlan } from './plans';
import { quoteOrder, type Quote } from './pricing';
import { buildOrderName, getProviderFor, type PayInstruction } from './providers';
import { scrubSecrets } from './redact';
import { expireIfDue, getSubscription } from './subscriptions';
import { toOrderView, toPayInstruction } from './views';
import { isPlanId, type PaymentOrder, type PayType, type ProviderId } from './types';
import { ZPAY_CHANNELS } from './types';

/** Order creation (spec 5.2 "createOrder concurrency protocol", RV-5). */

export interface BillableUser {
  id: string;
  username: string;
  role: string;
}

export interface CreateOrderInput {
  user: BillableUser;
  planId: unknown;
  periods: unknown;
  payType?: unknown;
  device?: unknown;
  clientIp: string;
}

export interface CreatedOrder {
  order: PaymentOrder;
  pay: PayInstruction;
}

/** Compute a quote for a user against the live catalogue. */
export function quoteForUser(
  user: BillableUser,
  planId: unknown,
  periods: unknown,
  now: number = Date.now(),
): Quote {
  if (user.role === 'admin') {
    throw new BillingError('admin_not_billable', 'administrators do not need a subscription', 403);
  }
  if (!isPlanId(planId)) throw badRequest('invalid_plan', 'unknown plan');
  const target = getPlan(planId);
  if (!target) throw badRequest('invalid_plan', 'unknown plan');
  expireIfDue(user.id, now);
  const subscription = getSubscription(user.id);
  const currentPlan = subscription ? getPlan(subscription.planId) : null;
  return quoteOrder({
    subscription,
    currentPlan,
    target,
    periods: typeof periods === 'string' ? Number(periods) : periods,
    now,
  });
}

function resolvePayType(mode: ProviderId, requested: unknown): PayType {
  if (mode === 'mock') return 'mock';
  const enabled = readBillingConfig().zpay.channels;
  const wanted = requested ?? enabled[0];
  if (
    !(ZPAY_CHANNELS as readonly unknown[]).includes(wanted) ||
    !enabled.includes(wanted as never)
  ) {
    throw badRequest('invalid_pay_type', 'this payment channel is not available');
  }
  return wanted as PayType;
}

/**
 * Create a pending order and ask the provider for payment instructions.
 *
 * Three phases (RV-5): a synchronous transaction (quote, cancel the old pending order, insert
 * the new one); the outbound call outside any transaction; a conditional write-back that loses
 * (`order_superseded`) when the same user placed another order meanwhile.
 *
 * @throws BillingError with the stable codes of spec 7.2; `payment_gateway_unavailable` carries
 *   the failed order in `extra.order`.
 */
export async function createOrder(
  input: CreateOrderInput,
  now: number = Date.now(),
): Promise<CreatedOrder> {
  const config = readBillingConfig();
  const mode = config.paymentMode;
  if (mode === 'zpay') {
    const missing = computeMissing(config);
    if (missing.length > 0) throw new BillingNotConfiguredError(missing);
  }
  const payType = resolvePayType(mode, input.payType);
  const device = input.device === 'mobile' ? 'mobile' : 'pc';

  const order = withTransaction(() => {
    assertOrderRate(input.user.id, now, mode);
    const quote = quoteForUser(input.user, input.planId, input.periods, now);
    const plan = getPlan(quote.planId);
    if (!plan) throw badRequest('invalid_plan', 'unknown plan');
    supersedePendingOrder(input.user.id, now);
    const created = insertPendingOrder(
      {
        userId: input.user.id,
        username: input.user.username,
        planId: plan.id,
        periods: quote.periods,
        action: quote.action,
        listCents: quote.listCents,
        creditCents: quote.creditCents,
        amountCents: quote.payableCents,
        provider: mode,
        payType,
        snapshot: {
          planId: plan.id,
          planNameZh: plan.nameZh,
          planNameEn: plan.nameEn,
          tier: plan.tier,
          periodDays: plan.periodDays,
          unitPriceCents: plan.priceCents,
          periods: quote.periods,
        },
        expiresAt: now + config.orderTtlMinutes * 60_000,
      },
      now,
    );
    appendEvent(
      {
        userId: input.user.id,
        kind: 'order_created',
        toPlan: plan.id,
        orderId: created.id,
        actor: `user:${input.user.id}`,
        detail: `${mode} ${quote.action} x${quote.periods}`,
      },
      now,
    );
    return created;
  });

  return finishCreate(
    order,
    input,
    { payType, device, notifyUrl: buildNotifyUrl(config.siteUrl) },
    now,
  );
}

async function finishCreate(
  order: PaymentOrder,
  input: CreateOrderInput,
  ctx: { payType: PayType; device: 'pc' | 'mobile'; notifyUrl: string },
  now: number,
): Promise<CreatedOrder> {
  let paymentInfo;
  try {
    paymentInfo = await getProviderFor(order.provider).createPayment({
      outTradeNo: order.outTradeNo,
      name: buildOrderName(order.snapshot.planNameEn, order.periods),
      amountCents: order.amountCents,
      payType: ctx.payType === 'mock' ? 'alipay' : ctx.payType,
      clientIp: input.clientIp,
      device: ctx.device,
      notifyUrl: ctx.notifyUrl,
    });
  } catch (error) {
    const reason = scrubSecrets(error instanceof Error ? error.message : 'gateway error');
    failOrder(order.id, reason, now);
    const failed = getOrder(order.id) as PaymentOrder;
    if (error instanceof PaymentGatewayError) {
      const refused = new PaymentGatewayError(
        'the payment gateway is temporarily unavailable; nothing was charged',
      );
      refused.extra.order = toOrderView(failed);
      throw refused;
    }
    throw error;
  }
  if (!attachPayment(order.id, paymentInfo, now)) {
    throw new BillingError('order_superseded', 'this order was replaced by a newer one', 409);
  }
  const stored = getOrder(order.id) as PaymentOrder;
  return { order: stored, pay: toPayInstruction(stored) };
}
