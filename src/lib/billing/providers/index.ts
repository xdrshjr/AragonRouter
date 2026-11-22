import { BillingNotConfiguredError } from '../errors';
import { readZPayCredentials } from '../config';
import type { ProviderId } from '../types';
import { mockProvider } from './mock';
import type { PaymentProvider } from './types';
import { createZPayProvider, type ZPayPing } from './zpay';

export type { PaymentProvider, PayInstruction } from './types';
export { resolveClientIp, buildOrderName } from './zpay';

/** A ZPay provider from the stored credentials, or `null` while they are incomplete. */
export function getZPayProvider(): (PaymentProvider & { ping(): Promise<ZPayPing> }) | null {
  const credentials = readZPayCredentials();
  return credentials ? createZPayProvider(credentials) : null;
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
