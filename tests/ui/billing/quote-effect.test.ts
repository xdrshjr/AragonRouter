/**
 * Regression (walkthrough, W2-9): the checkout dialog sat on "calculating the price…" forever.
 * `useQuote` dispatched `quoteLoading`, which flipped its own effect dependency and so the
 * cleanup aborted the request it had just started. The state machine tests could not see it;
 * only a real effect lifecycle can.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReducer } from 'react';
import {
  INITIAL_CHECKOUT,
  checkoutReducer,
} from '@/components/console/billing/checkout-state';
import { useQuote } from '@/components/console/billing/use-checkout';
import { installHeadlessDom, renderHeadless, until } from '../media/support/hook-host';

const getSubscriptionQuote = vi.fn();

vi.mock('@/components/console/api', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return { ...original, getSubscriptionQuote: (...args: unknown[]) => getSubscriptionQuote(...args) };
});
vi.mock('@/i18n/LocaleProvider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en' }),
}));

const uninstall = installHeadlessDom();
afterAll(() => uninstall());

const QUOTE = {
  planId: 'basic',
  periods: 1,
  listCents: 10,
  action: 'new',
  creditCents: 0,
  payableCents: 10,
  newPeriodEnd: 1,
  currency: 'CNY',
};

function useHarness() {
  const [state, dispatch] = useReducer(checkoutReducer, INITIAL_CHECKOUT);
  useQuote(state, dispatch);
  return { state, dispatch };
}

beforeEach(() => {
  getSubscriptionQuote.mockReset();
});

describe('useQuote', () => {
  it('delivers the quote instead of aborting its own request', async () => {
    getSubscriptionQuote.mockImplementation(
      (_plan: string, _periods: number, signal: AbortSignal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          );
          setTimeout(() => resolve(QUOTE), 5);
        }),
    );
    const host = renderHeadless(useHarness);
    host.act(() => host.current.dispatch({ type: 'open', planId: 'basic' }));
    await until(
      () => ['ready', 'error'].includes(host.current.state.quote.status),
      'the quote to settle',
    );
    expect(host.current.state.quote.status).toBe('ready');
    expect(getSubscriptionQuote).toHaveBeenCalledTimes(1);
    host.unmount();
  });

  it('asks again when the member picks another length', async () => {
    getSubscriptionQuote.mockResolvedValue(QUOTE);
    const host = renderHeadless(useHarness);
    host.act(() => host.current.dispatch({ type: 'open', planId: 'basic' }));
    await until(() => host.current.state.quote.status === 'ready', 'the first quote');
    host.act(() => host.current.dispatch({ type: 'setPeriods', periods: 3 }));
    await until(() => host.current.state.quote.status === 'ready', 'the second quote');
    expect(getSubscriptionQuote).toHaveBeenCalledTimes(2);
    expect(getSubscriptionQuote.mock.calls[1]?.[1]).toBe(3);
    host.unmount();
  });
});
