'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/components/auth/auth-context';
import {
  cancelMyOrder,
  cancelMySubscription,
  isUnauthorized,
  type OrderView,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import { CheckoutDialog } from '@/components/console/billing/CheckoutDialog';
import { CurrentPlanCard } from '@/components/console/billing/CurrentPlanCard';
import { OrderHistory } from '@/components/console/billing/OrderHistory';
import { PendingOrderBanner } from '@/components/console/billing/PendingOrderBanner';
import { PlanGrid } from '@/components/console/billing/PlanGrid';
import { QuotaBanner } from '@/components/console/billing/QuotaBanner';
import { ReceiptDialog } from '@/components/console/billing/ReceiptDialog';
import {
  emitBillingChanged,
  useBilling,
  useOrderHistory,
} from '@/components/console/billing/use-billing';
import type { CheckoutTarget } from '@/components/console/billing/use-checkout';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** Where an administrator is sent: billing for them is subscription management. */
const SUBSCRIPTIONS_HREF = '/console/subscriptions';

function PageHeader(): ReactNode {
  const { t } = useI18n();
  return (
    <div>
      <p className="label-caps">{t('billing.page.eyebrow')}</p>
      <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{t('billing.page.title')}</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">{t('billing.page.description')}</p>
    </div>
  );
}

/** An administrator is not billable: say so and point at the page that manages everyone. */
function AdminNote(): ReactNode {
  const { t } = useI18n();
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <ShieldCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-text">{t('billing.page.adminNoteTitle')}</p>
          <p className="text-xs leading-5 text-muted">{t('billing.page.adminNoteBody')}</p>
        </div>
      </div>
      <Link
        href={SUBSCRIPTIONS_HREF}
        className="text-xs font-medium text-brand underline-offset-2 hover:underline"
      >
        {t('billing.page.adminNoteLink')}
      </Link>
    </Card>
  );
}

/** The member's billing page once identity is known to be a plain member. */
function MemberBilling(): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const billing = useBilling(true);
  const history = useOrderHistory(true);
  const [target, setTarget] = useState<CheckoutTarget | null>(null);
  const [periods, setPeriods] = useState(1);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState<OrderView | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<OrderView | null>(null);
  const gridRef = useRef<HTMLElement | null>(null);
  const cancelSubscription = useAsyncAction();
  const cancelOrder = useAsyncAction();
  useSessionExpiryRedirect(billing.error ?? history.error);

  const status = billing.subscription?.subscription.status;
  useEffect(() => {
    if (status === 'expired') {
      toast.push({ title: t('billing.toast.expired'), tone: 'warning' });
    }
  }, [status, t, toast]);

  const closeCheckout = useCallback(() => {
    setTarget(null);
  }, []);
  const scrollToPlans = useCallback(() => {
    gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    gridRef.current?.focus({ preventScroll: true });
  }, []);

  const { run: runCancelSubscription } = cancelSubscription;
  const confirmCancelSubscription = useCallback(() => {
    void runCancelSubscription(() => cancelMySubscription()).then((result) => {
      if (result === null) return;
      setConfirmCancel(false);
      emitBillingChanged();
      toast.push({ title: t('billing.toast.cancelled'), tone: 'success' });
    });
  }, [runCancelSubscription, t, toast]);

  const { run: runCancelOrder } = cancelOrder;
  const confirmCancelOrder = useCallback(() => {
    if (orderToCancel === null) return;
    void runCancelOrder(() => cancelMyOrder(orderToCancel.id)).then((result) => {
      if (result === null) return;
      setOrderToCancel(null);
      emitBillingChanged();
      toast.push({ title: t('billing.toast.orderCancelled'), tone: 'success' });
    });
  }, [orderToCancel, runCancelOrder, t, toast]);

  const failure = billing.error ?? billing.plansError;
  const data = billing.subscription;
  const plans = billing.plans;
  return (
    <div className="space-y-4">
      <PageHeader />
      {failure !== null && !isUnauthorized(failure) ? (
        <ErrorState
          title={t('billing.page.loadFailedTitle')}
          message={describeBillingError(t, failure)}
          action={
            <Button size="sm" variant="secondary" onClick={billing.refreshAll}>
              {t('billing.page.retry')}
            </Button>
          }
        />
      ) : null}
      {billing.loading && data === null ? (
        <div role="status">
          <LoadingBlock label={t('billing.page.loading')} />
        </div>
      ) : null}
      {data !== null ? (
        <>
          {data.pendingOrder !== null ? (
            <PendingOrderBanner
              order={data.pendingOrder}
              onContinue={() => {
                setTarget({ kind: 'resume', orderId: data.pendingOrder?.id ?? '' });
              }}
              onCancel={() => {
                setOrderToCancel(data.pendingOrder);
              }}
            />
          ) : null}
          <QuotaBanner data={data} plans={plans} onUpgrade={scrollToPlans} />
          <CurrentPlanCard
            data={data}
            onRenew={() => {
              setTarget({ kind: 'new', planId: data.plan.id, periods });
            }}
            onUpgrade={scrollToPlans}
            onCancel={() => {
              cancelSubscription.reset();
              setConfirmCancel(true);
            }}
          />
          {plans !== null ? (
            <PlanGrid
              ref={gridRef}
              plans={plans}
              data={data}
              periods={periods}
              onPeriodsChange={setPeriods}
              onSelect={(planId, chosen) => {
                setTarget({ kind: 'new', planId, periods: chosen });
              }}
            />
          ) : null}
        </>
      ) : null}
      <OrderHistory
        history={history}
        onContinue={(order) => {
          setTarget({ kind: 'resume', orderId: order.id });
        }}
        onCancel={(order) => {
          cancelOrder.reset();
          setOrderToCancel(order);
        }}
        onReceipt={setReceiptOrder}
      />
      <ReceiptDialog
        order={receiptOrder}
        onClose={() => {
          setReceiptOrder(null);
        }}
      />
      {data !== null && plans !== null ? (
        <CheckoutDialog target={target} data={data} plans={plans} onClose={closeCheckout} />
      ) : null}
      <ConfirmDialog
        open={confirmCancel}
        title={t('billing.cancel.title')}
        description={t('billing.cancel.body')}
        confirmLabel={t('billing.cta.cancelSubscription')}
        destructive
        busy={cancelSubscription.pending}
        error={
          cancelSubscription.error ? describeBillingError(t, cancelSubscription.error) : null
        }
        onConfirm={confirmCancelSubscription}
        onCancel={() => {
          setConfirmCancel(false);
        }}
      />
      <ConfirmDialog
        open={orderToCancel !== null}
        title={t('billing.cancelOrder.title')}
        description={t('billing.cancelOrder.body')}
        confirmLabel={t('billing.cta.cancelOrder')}
        destructive
        busy={cancelOrder.pending}
        error={cancelOrder.error ? describeBillingError(t, cancelOrder.error) : null}
        onConfirm={confirmCancelOrder}
        onCancel={() => {
          setOrderToCancel(null);
        }}
      />
    </div>
  );
}

/**
 * `/console/billing`: the member's subscription page. Identity is resolved before anything is
 * requested, so an administrator sees a note (and fires no member request) and a guest is
 * already held back by the shell's sign-in mask.
 */
export function BillingPanel(): ReactNode {
  const auth = useAuth();
  const { t } = useI18n();
  if (auth.status === 'loading') return <LoadingBlock label={t('billing.page.loading')} />;
  if (auth.isAdmin) {
    return (
      <div className="space-y-4">
        <PageHeader />
        <AdminNote />
      </div>
    );
  }
  return auth.user === null ? null : <MemberBilling />;
}
