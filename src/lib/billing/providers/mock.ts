import type { CreatePaymentResult, PaymentProvider, ProviderOrderState } from './types';

/**
 * Simulated payment (spec 5.8.1): no network, no state. The "cashier" lives in the UI and
 * answers through `POST /api/me/orders/{id}/mock-pay`, which settles the order itself.
 */
export const mockProvider: PaymentProvider = {
  id: 'mock',
  async createPayment(): Promise<CreatePaymentResult> {
    return { kind: 'mock' };
  },
  async queryOrder(): Promise<ProviderOrderState> {
    return { paid: false };
  },
};
