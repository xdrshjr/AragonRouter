import { BillingNotConfiguredError, PaymentGatewayError } from '../errors';
import { readZPayCredentials } from '../config';
import { recordGateway } from '../health';
import type { ProviderId } from '../types';
import { mockProvider } from './mock';
import type { PaymentProvider } from './types';
import { createZPayProvider, type ZPayPing } from './zpay';

export type { PaymentProvider, PayInstruction } from './types';
export { resolveClientIp, buildOrderName } from './zpay';

/**
 * A refusal ZPay itself worded ("ZPay: ...") proves the gateway was reachable, so it counts as
 * a healthy answer; only transport faults (unreachable, timeout, bad body) count as failures.
 */
function isGatewayAnswer(error: unknown): boolean {
  return error instanceof PaymentGatewayError && error.message.startsWith('ZPay');
}

/** Record every create / query outcome for the health card without changing the result. */
async function observed<T>(work: () => Promise<T>): Promise<T> {
  try {
    const result = await work();
    recordGateway('ok');
    return result;
  } catch (error) {
    if (isGatewayAnswer(error)) recordGateway('ok');
    else recordGateway('fail', error instanceof Error ? error.message : 'unknown');
    throw error;
  }
}

function withHealth<T extends PaymentProvider>(provider: T): T {
  return {
    ...provider,
    createPayment: (input) => observed(() => provider.createPayment(input)),
    queryOrder: (outTradeNo, options) => observed(() => provider.queryOrder(outTradeNo, options)),
  };
}

/** A ZPay provider from the stored credentials, or `null` while they are incomplete. */
export function getZPayProvider(): (PaymentProvider & { ping(): Promise<ZPayPing> }) | null {
  const credentials = readZPayCredentials();
  return credentials ? withHealth(createZPayProvider(credentials)) : null;
}

/**
 * The provider for a mode / an order's own `provider` (spec 5.8: the order, not the current
 * mode, decides who handles it).
 *
 * @throws BillingNotConfiguredError for `zpay` without complete credentials.
 */
export function getProviderFor(id: ProviderId): PaymentProvider {
  if (id === 'mock') return mockProvider;
  const provider = getZPayProvider();
  if (!provider) throw new BillingNotConfiguredError(['apiUrl', 'pid', 'key']);
  return provider;
}
