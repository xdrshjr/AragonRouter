'use client';

import { useCallback, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import type { MySubscription, PlanCard } from '@/components/console/api';
import { formatCents } from '@/components/console/billing/billing-format';
import { CheckoutConfirmStep } from '@/components/console/billing/CheckoutConfirmStep';
import { CheckoutResult, resultTitleKey } from '@/components/console/billing/CheckoutResult';
import { MockCashier } from '@/components/console/billing/MockCashier';
import { QrPayment } from '@/components/console/billing/QrPayment';
import {
  useCheckout,
  type Checkout,
  type CheckoutTarget,
} from '@/components/console/billing/use-checkout';
import { NARROW_QUERY, useMediaQuery } from '@/components/console/use-media-query';
import { ORDERS_ANCHOR } from '@/components/console/billing/OrderHistory';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface CheckoutDialogProps {
  /** What to check out; `null` keeps the dialog closed. */
  target: CheckoutTarget | null;
  data: MySubscription;
  plans: readonly PlanCard[];
  onClose: () => void;
}

const STEP_TITLES = {
  confirm: 'billing.checkout.titleConfirm',
  pay: 'billing.checkout.titlePay',
} as const satisfies Record<string, MessageKey>;

function dialogTitleKey(checkout: Checkout): MessageKey {
  const { step, outcome } = checkout.state;
  if (step === 'result' && outcome !== null) return resultTitleKey(outcome);
  return STEP_TITLES[step === 'pay' ? 'pay' : 'confirm'];
}

/** The footer of the current step; the mock cashier carries its own buttons in the body. */
function CheckoutFooter({ checkout }: { checkout: Checkout }): ReactNode {
  const { t } = useI18n();
  const { state } = checkout;
  if (state.step === 'confirm') {
    const quote = state.quote.status === 'ready' ? state.quote.quote : null;
    return (
      <>
        <Button variant="secondary" size="sm" onClick={checkout.finish} disabled={state.busy}>
          {t('common.actions.cancel')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={checkout.submit}
          disabled={!checkout.canSubmit}
          loading={state.busy}
          loadingLabel={t('billing.checkout.creating')}
        >
          {quote === null
            ? t('billing.checkout.continue')
            : t('billing.checkout.pay', { amount: formatCents(quote.payableCents) })}
        </Button>
      </>
    );
  }
  if (state.step === 'pay') {
    if (state.pay?.kind !== 'qr') return null;
    return (
      <>
        <Button variant="ghost" size="sm" onClick={checkout.cancelOrder} disabled={state.busy}>
          {t('billing.cta.cancelOrder')}
        </Button>
        <Button variant="secondary" size="sm" onClick={checkout.finish} disabled={state.busy}>
          {t('billing.qr.payLater')}
        </Button>
      </>
    );
  }
  const retry = state.outcome === 'failed' || state.outcome === 'expired';
  return (
    <>
      {retry ? (
        <Button variant="secondary" size="sm" onClick={checkout.payAgain}>
          {t('billing.result.payAgain')}
        </Button>
      ) : null}
      <Button variant="primary" size="sm" onClick={checkout.finish}>
        {t('billing.result.done')}
      </Button>
    </>
  );
}

function PayStep({ checkout }: { checkout: Checkout }): ReactNode {
  const isMobile = useMediaQuery(NARROW_QUERY);
  const { order, pay, busy } = checkout.state;
  if (order === null) return null;
  if (pay?.kind === 'qr') {
    return (
      <QrPayment
        order={order}
        pay={pay}
        polling={checkout.polling}
        isMobile={isMobile}
        onKeepWaiting={checkout.keepWaiting}
      />
    );
  }
  return (
    <MockCashier
      order={order}
      busy={busy}
      onSettle={checkout.settleMock}
      onCancel={checkout.cancelOrder}
    />
  );
}

/**
 * Checkout in one dialog (spec 9.1): confirm the order, pay it, see the result.
 *
 * Closing while a real payment is pending does not cancel it: the order stays pending for
 * 30 minutes and the page offers "continue paying". Focus handling, Escape and the scroll lock
 * come from `Modal`; status changes are announced by the polite live regions inside the steps.
 */
export function CheckoutDialog({ target, data, plans, onClose }: CheckoutDialogProps): ReactNode {
  const { t } = useI18n();
  const checkout = useCheckout(target, data, onClose);
  const { state } = checkout;
  const plan = plans.find((candidate) => candidate.id === state.planId) ?? null;
  const { finish } = checkout;
  const viewOrders = useCallback(() => {
    finish();
    window.setTimeout(() => {
      document.getElementById(ORDERS_ANCHOR)?.scrollIntoView({ behavior: 'smooth' });
    }, 0);
  }, [finish]);
  const isResuming = target?.kind === 'resume' && state.order === null && state.error === null;
  return (
    <Modal
      open={target !== null}
      onClose={checkout.finish}
      title={t(dialogTitleKey(checkout))}
      size="md"
      busy={state.busy}
      error={state.error}
      footer={isResuming ? null : <CheckoutFooter checkout={checkout} />}
    >
      {isResuming ? <LoadingBlock label={t('billing.checkout.loadingOrder')} /> : null}
      {!isResuming && state.step === 'confirm' && state.planId !== null ? (
        <CheckoutConfirmStep
          plan={plan}
          state={state}
          payment={data.payment}
          onPeriodsChange={checkout.setPeriods}
          onPayTypeChange={checkout.setPayType}
        />
      ) : null}
      {state.step === 'pay' ? <PayStep checkout={checkout} /> : null}
      {state.step === 'result' ? (
        <CheckoutResult state={state} onViewOrders={viewOrders} />
      ) : null}
    </Modal>
  );
}
