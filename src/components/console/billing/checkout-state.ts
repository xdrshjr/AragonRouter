import type {
  OrderStatus,
  OrderView,
  PayInstruction,
  PayType,
  PlanId,
  Quote,
  SubscriptionState,
} from '@/components/console/api';

/**
 * The checkout dialog's state machine: confirm -> pay -> result.
 *
 * A pure reducer, so the order of the steps, what each step may do and how a settled order
 * maps onto a result are asserted without a DOM. The dialog only renders the state and turns
 * clicks and responses into the events below.
 */

/** Purchase lengths the dialog offers, in periods of the plan's own length. */
export const PERIOD_CHOICES: readonly number[] = [1, 3, 6, 12];

export type CheckoutStep = 'confirm' | 'pay' | 'result';
/**
 * `received` = the money arrived but the subscription did not change (a skipped fulfilment
 * waiting for an administrator). It is deliberately not `success` (B-15).
 */
export type CheckoutOutcome = 'success' | 'received' | 'failed' | 'cancelled' | 'expired';

export type QuoteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; quote: Quote }
  | { status: 'error'; message: string };

export interface CheckoutState {
  step: CheckoutStep;
  planId: PlanId | null;
  periods: number;
  payType: PayType;
  quote: QuoteState;
  order: OrderView | null;
  pay: PayInstruction | null;
  outcome: CheckoutOutcome | null;
  /** Set once an order paid: what the member now has. */
  subscription: SubscriptionState | null;
  /** A request of this dialog is in flight (creating, paying or cancelling). */
  busy: boolean;
  /** The failure of the last action, already in the member's language. */
  error: string | null;
}

export type CheckoutEvent =
  | { type: 'open'; planId: PlanId; periods?: number; payType?: PayType }
  | {
      type: 'resume';
      order: OrderView;
      pay: PayInstruction | null;
      subscription?: SubscriptionState | null;
    }
  | { type: 'setPeriods'; periods: number }
  | { type: 'setPayType'; payType: PayType }
  | { type: 'quoteLoading' }
  | { type: 'quoteReady'; quote: Quote }
  | { type: 'quoteFailed'; message: string }
  | { type: 'actionStarted' }
  | { type: 'actionFailed'; message: string }
  | { type: 'orderCreated'; order: OrderView; pay: PayInstruction }
  | { type: 'orderSettled'; order: OrderView; subscription: SubscriptionState | null }
  | { type: 'close' };

export const INITIAL_CHECKOUT: CheckoutState = {
  step: 'confirm',
  planId: null,
  periods: 1,
  payType: 'alipay',
  quote: { status: 'idle' },
  order: null,
  pay: null,
  outcome: null,
  subscription: null,
  busy: false,
  error: null,
};

const OUTCOMES: Readonly<Record<Exclude<OrderStatus, 'pending'>, CheckoutOutcome>> = {
  paid: 'success',
  failed: 'failed',
  cancelled: 'cancelled',
  expired: 'expired',
  // A refund cannot happen inside the dialog; if one is read, "not completed" is the honest word.
  refunded: 'failed',
};

/**
 * The result a settled order stands for; `null` while it is still pending. A paid order only
 * counts as success once it was delivered: `pending_review` is "received" (B-15).
 */
export function outcomeOfOrder(order: OrderView): CheckoutOutcome | null {
  if (order.status === 'pending') return null;
  if (order.status === 'paid' && order.delivery === 'pending_review') return 'received';
  return OUTCOMES[order.status];
}

/** True when `value` is one of the offered lengths. */
export function isValidPeriods(value: number): boolean {
  return PERIOD_CHOICES.includes(value);
}

function settle(
  state: CheckoutState,
  order: OrderView,
  subscription: SubscriptionState | null,
): CheckoutState {
  const outcome = outcomeOfOrder(order);
  if (outcome === null) return { ...state, order, busy: false, error: null };
  return {
    ...state,
    step: 'result',
    order,
    outcome,
    subscription: subscription ?? state.subscription,
    busy: false,
    error: null,
  };
}

/** The dialog's transition function. An event that does not fit the step is ignored. */
export function checkoutReducer(state: CheckoutState, event: CheckoutEvent): CheckoutState {
  switch (event.type) {
    case 'open':
      return {
        ...INITIAL_CHECKOUT,
        planId: event.planId,
        periods: event.periods !== undefined && isValidPeriods(event.periods) ? event.periods : 1,
        payType: event.payType ?? 'alipay',
      };
    case 'resume': {
      const resumed: CheckoutState = {
        ...INITIAL_CHECKOUT,
        step: 'pay',
        planId: event.order.planId,
        periods: event.order.periods,
        order: event.order,
        pay: event.pay,
      };
      // An order that is no longer pending goes through the same door as a polled one.
      return settle(resumed, event.order, event.subscription ?? null);
    }
    case 'setPeriods':
      if (state.step !== 'confirm' || !isValidPeriods(event.periods)) return state;
      return { ...state, periods: event.periods, quote: { status: 'idle' }, error: null };
    case 'setPayType':
      return state.step === 'confirm' ? { ...state, payType: event.payType } : state;
    case 'quoteLoading':
      return state.step === 'confirm' ? { ...state, quote: { status: 'loading' } } : state;
    case 'quoteReady':
      return state.step === 'confirm'
        ? { ...state, quote: { status: 'ready', quote: event.quote } }
        : state;
    case 'quoteFailed':
      return state.step === 'confirm'
        ? { ...state, quote: { status: 'error', message: event.message } }
        : state;
    case 'actionStarted':
      return { ...state, busy: true, error: null };
    case 'actionFailed':
      return { ...state, busy: false, error: event.message };
    case 'orderCreated':
      if (state.step !== 'confirm') return state;
      return {
        ...state,
        step: 'pay',
        order: event.order,
        pay: event.pay,
        busy: false,
        error: null,
      };
    case 'orderSettled':
      return state.step === 'confirm' ? state : settle(state, event.order, event.subscription);
    case 'close':
      return INITIAL_CHECKOUT;
  }
}

/** The order can be submitted: a quote is ready and nothing else is running. */
export function canSubmitCheckout(state: CheckoutState): boolean {
  return state.step === 'confirm' && state.quote.status === 'ready' && !state.busy;
}

/** Closing mid-payment keeps the order (it stays pending for the member to resume). */
export function keepsOrderOnClose(state: CheckoutState): boolean {
  return state.step === 'pay' && state.order !== null && state.order.status === 'pending';
}

/**
 * The channel that will really be sent: the member's pick when the administrator still offers
 * it, otherwise the first enabled one (a channel can be switched off between two visits).
 */
export function effectivePayType(picked: PayType, channels: readonly PayType[]): PayType {
  return channels.includes(picked) ? picked : (channels[0] ?? picked);
}
