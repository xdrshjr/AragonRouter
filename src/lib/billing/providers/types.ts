import type { PayType, ProviderId } from '../types';

/** Provider-neutral payment contract (spec 5.8). Providers only translate and do HTTP. */

export interface CreatePaymentInput {
  outTradeNo: string;
  name: string;
  amountCents: number;
  payType: Exclude<PayType, 'mock'>;
  clientIp: string;
  device: 'pc' | 'mobile';
  notifyUrl: string;
}

export interface CreatePaymentResult {
  kind: 'qr' | 'mock';
  payUrl?: string;
  qrCodeUrl?: string;
  imgUrl?: string;
  tradeNo?: string;
}

export interface ProviderOrderState {
  paid: boolean;
  tradeNo?: string;
  amountCents?: number;
}

export interface QueryOptions {
  /** Hard timeout of the outbound request. */
  timeoutMs?: number;
}

export interface PaymentProvider {
  readonly id: ProviderId;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  queryOrder(outTradeNo: string, options?: QueryOptions): Promise<ProviderOrderState>;
}

/** What a user needs to pay an order: nothing for mock, an image / link for ZPay. */
export type PayInstruction =
  | { kind: 'mock' }
  | { kind: 'qr'; qrCodeUrl?: string; imgUrl?: string; payUrl?: string };
