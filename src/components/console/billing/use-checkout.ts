'use client';

import { useCallback, useEffect, useReducer } from 'react';
import {
  cancelMyOrder,
  createMyOrder,
  getMyOrder,
  getSubscriptionQuote,
  isAbortError,
  mockPayOrder,
  type MockOutcome,
  type MySubscription,
  type PlanId,
} from '@/components/console/api';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import {
  INITIAL_CHECKOUT,
  canSubmitCheckout,
  checkoutReducer,
  effectivePayType,
  keepsOrderOnClose,
  type CheckoutEvent,
  type CheckoutState,
} from '@/components/console/billing/checkout-state';
import { emitBillingChanged } from '@/components/console/billing/use-billing';
import {
  useOrderPolling,
  type PollingPhase,
} from '@/components/console/billing/use-order-polling';
import { useI18n } from '@/i18n/LocaleProvider';

/** What opens the dialog: a fresh purchase, or an order that is still waiting for money. */
export type CheckoutTarget =
  | { kind: 'new'; planId: PlanId; periods: number }
  | { kind: 'resume'; orderId: string };

export interface Checkout {
  state: CheckoutState;
  polling: PollingPhase;
  canSubmit: boolean;
  setPeriods: (periods: number) => void;
  setPayType: (payType: 'alipay' | 'wxpay') => void;
  submit: () => void;
  settleMock: (outcome: MockOutcome) => Promise<boolean>;
  cancelOrder: () => void;
  payAgain: () => void;
  keepWaiting: () => void;
  /** Close the dialog; a pending order stays pending and the page is told to re-read. */
  finish: () => void;
}

/** Cashier devices the order records: a narrow screen is treated as a phone. */
function deviceOf(): 'pc' | 'mobile' {
  const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;
  return isNarrow ? 'mobile' : 'pc';
}

/**
 * The quote of the current plan and period: fetched whenever either changes. The effect is
 * keyed on the request itself, never on the quote's own status: dispatching `quoteLoading`
 * would otherwise flip a dependency and the cleanup would abort the request just started.
 */
export function useQuote(state: CheckoutState, dispatch: (event: CheckoutEvent) => void): void {
  const { t } = useI18n();
  const { step, planId, periods } = state;
  const isQuoteIdle = state.quote.status === 'idle';
  useEffect(() => {
    if (step !== 'confirm' || planId === null || !isQuoteIdle) return;
    const controller = new AbortController();
    dispatch({ type: 'quoteLoading' });
    getSubscriptionQuote(planId, periods, controller.signal)
      .then((result) => {
        dispatch({ type: 'quoteReady', quote: result });
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        dispatch({ type: 'quoteFailed', message: describeBillingError(t, error) });
      });
    return () => {
      controller.abort();
    };
    // `dispatch` is stable; `isQuoteIdle` is read once per (step, plan, periods) change, and
    // `setPeriods` resets the quote to idle in the same update that changes `periods`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, planId, periods]);
}

/** Load the order a "continue paying" click points at. */
function useResume(
  target: CheckoutTarget | null,
  dispatch: (event: CheckoutEvent) => void,
): void {
  const { t } = useI18n();
  const orderId = target?.kind === 'resume' ? target.orderId : null;
  useEffect(() => {
    if (orderId === null) return;
    const controller = new AbortController();
    getMyOrder(orderId, controller.signal)
      .then((detail) => {
        if (detail.order.status === 'pending') {
          dispatch({ type: 'resume', order: detail.order, pay: detail.pay });
        } else {
          dispatch({
            type: 'resume',
            order: detail.order,
            pay: null,
            subscription: detail.subscription,
          });
        }
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        dispatch({ type: 'actionFailed', message: describeBillingError(t, error) });
      });
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);
}

/**
 * The checkout dialog's controller: the reducer, the quote, the order requests and the payment
 * polling. The dialog stays presentational; every transition of the flow is here and in
 * {@link checkoutReducer}.
 */
export function useCheckout(
  target: CheckoutTarget | null,
  data: MySubscription,
  onClose: () => void,
): Checkout {
  const { t } = useI18n();
  const [state, dispatch] = useReducer(checkoutReducer, INITIAL_CHECKOUT);
  const targetKey = target === null ? null : target.kind === 'new'
    ? `new:${target.planId}:${target.periods}`
    : `resume:${target.orderId}`;

  useEffect(() => {
    if (target === null) {
      dispatch({ type: 'close' });
    } else if (target.kind === 'new') {
      dispatch({ type: 'open', planId: target.planId, periods: target.periods });
    }
    // The key identifies the target; re-running for an equal target would reset the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);
  useQuote(state, dispatch);
  useResume(target, dispatch);

  const polling = useOrderPolling({
    orderId: state.order?.id ?? null,
    enabled:
      target !== null &&
      state.step === 'pay' &&
      state.order?.status === 'pending' &&
      state.pay?.kind === 'qr',
    onDetail: (detail) => {
      dispatch({ type: 'orderSettled', order: detail.order, subscription: detail.subscription });
    },
    onSettled: () => {
      emitBillingChanged();
    },
  });

  const fail = useCallback(
    (error: unknown) => {
      dispatch({ type: 'actionFailed', message: describeBillingError(t, error) });
    },
    [t],
  );

  const submit = useCallback(() => {
    if (state.planId === null || !canSubmitCheckout(state)) return;
    dispatch({ type: 'actionStarted' });
    const payType =
      data.payment.mode === 'zpay'
        ? effectivePayType(state.payType, data.payment.channels)
        : undefined;
    createMyOrder({ planId: state.planId, periods: state.periods, payType, device: deviceOf() })
      .then((created) => {
        dispatch({ type: 'orderCreated', order: created.order, pay: created.pay });
        emitBillingChanged();
      })
      .catch(fail);
  }, [data.payment.mode, fail, state]);

  const settleMock = useCallback(
    async (outcome: MockOutcome): Promise<boolean> => {
      if (state.order === null) return false;
      dispatch({ type: 'actionStarted' });
      try {
        const result = await mockPayOrder(state.order.id, outcome);
        dispatch({ type: 'orderSettled', order: result.order, subscription: result.subscription });
        emitBillingChanged();
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    [fail, state.order],
  );

  const cancelOrder = useCallback(() => {
    if (state.order === null) return;
    dispatch({ type: 'actionStarted' });
    cancelMyOrder(state.order.id)
      .then((order) => {
        dispatch({ type: 'orderSettled', order, subscription: null });
        emitBillingChanged();
      })
      .catch(fail);
  }, [fail, state.order]);

  const payAgain = useCallback(() => {
    if (state.planId === null) return;
    dispatch({ type: 'open', planId: state.planId, periods: state.periods });
  }, [state.planId, state.periods]);

  const finish = useCallback(() => {
    if (keepsOrderOnClose(state) || state.step === 'result') emitBillingChanged();
    onClose();
  }, [onClose, state]);

  return {
    state,
    polling: polling.phase,
    canSubmit: canSubmitCheckout(state),
    setPeriods: (periods) => {
      dispatch({ type: 'setPeriods', periods });
    },
    setPayType: (payType) => {
      dispatch({ type: 'setPayType', payType });
    },
    submit,
    settleMock,
    cancelOrder,
    payAgain,
    keepWaiting: polling.restart,
    finish,
  };
}
