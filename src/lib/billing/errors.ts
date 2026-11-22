import type { BillingErrorCode } from '@/lib/billing/types';

/** A billing failure with a stable machine code and the HTTP status it maps to. */
export class BillingError extends Error {
  readonly code: BillingErrorCode;
  readonly status: number;
  readonly extra: Record<string, unknown>;

  constructor(
    code: BillingErrorCode,
    message: string,
    status: number,
    extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'BillingError';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** 400: the request itself is malformed. */
export function badRequest(
  code: BillingErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): BillingError {
  return new BillingError(code, message, 400, extra);
}

/** 409: well-formed but conflicts with the current state. */
export function conflict(
  code: BillingErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): BillingError {
  return new BillingError(code, message, 409, extra);
}

export class PlanNotPurchasableError extends BillingError {
  constructor(planId: string) {
    super('plan_not_purchasable', `plan ${planId} cannot be purchased`, 422);
  }
}

export class DowngradeNotAllowedError extends BillingError {
  constructor() {
    super(
      'downgrade_not_allowed',
      'downgrading during a paid period is not allowed: wait for it to end, ' +
        'or cancel the subscription first',
      409,
    );
  }
}

export class OrderStateError extends BillingError {
  constructor(code: BillingErrorCode, message: string) {
    super(code, message, 409);
  }
}

export class PaymentGatewayError extends BillingError {
  constructor(message = 'the payment gateway is temporarily unavailable') {
    super('payment_gateway_unavailable', message, 502);
  }
}

export class BillingNotConfiguredError extends BillingError {
  constructor(missing: string[] = [], status = 503) {
    super('billing_not_configured', 'payment is not configured', status, { missing });
  }
}

/**
 * Map a billing error onto the standard `{error:{message,code}}` envelope.
 * Built by hand (no `api-helpers` import) because `api-helpers` calls this function.
 */
export function mapBillingError(error: unknown): Response | null {
  if (!(error instanceof BillingError)) return null;
  const body = { error: { message: error.message, code: error.code, ...error.extra } };
  return new Response(JSON.stringify(body), {
    status: error.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
