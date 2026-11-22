'use client';

import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useDialogBehavior } from '@/components/ui/use-dialog-behavior';
import type { OrderView } from '@/components/console/api';
import {
  ACTION_KEYS,
  ORDER_STATUS_KEYS,
  PAY_TYPE_KEYS,
} from '@/components/console/billing/billing-copy';
import {
  formatCents,
  formatEpochDateTime,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { MockBadge } from '@/components/console/billing/MockBadge';
import { receiptViewOf } from '@/components/console/billing/receipt-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ReceiptDialogProps {
  /** The order to print; `null` keeps the dialog closed. */
  order: OrderView | null;
  onClose: () => void;
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-xs leading-5 text-muted">{label}</dt>
      <dd
        className={`min-w-0 break-all text-right text-sm leading-5 text-text ${mono ? 'mono' : ''}`}
      >
        {value}
      </dd>
    </div>
  );
}

/** The receipt itself: pure markup of one order, shared by the dialog and the tests. */
export function ReceiptBody({ order, titleId }: { order: OrderView; titleId?: string }): ReactNode {
  const { t, locale } = useI18n();
  const view = receiptViewOf(order);
  return (
    <div className="relative overflow-hidden px-5 py-4">
      {view.isMock ? (
        <span
          aria-hidden="true"
          data-testid="receipt-watermark"
          data-print-watermark
          className={
            'pointer-events-none absolute inset-0 flex select-none items-center justify-center ' +
            '-rotate-[24deg] text-5xl font-semibold tracking-widest text-warning/20'
          }
        >
          {t('billing.receipt.watermark')}
        </span>
      ) : null}
      <h2 id={titleId} className="text-base font-semibold leading-6 text-text">
        {t('billing.receipt.title')}
      </h2>
      {view.isMock ? (
        <div className="mt-2 space-y-1">
          <MockBadge />
          <p className="text-[11px] leading-4 text-muted">{t('billing.receipt.mockNotice')}</p>
        </div>
      ) : null}
      <dl className="mt-3 divide-y divide-border">
        <Row label={t('billing.receipt.orderNo')} value={order.outTradeNo} mono />
        <Row label={t('billing.receipt.plan')} value={pickLocalized(order.planName, locale)} />
        <Row label={t('billing.receipt.periods')} value={String(order.periods)} />
        <Row label={t('billing.receipt.type')} value={t(ACTION_KEYS[order.action])} />
        <Row label={t('billing.receipt.listPrice')} value={formatCents(order.listCents)} mono />
        {view.showCredit ? (
          <Row
            label={t('billing.receipt.credit')}
            value={`-${formatCents(order.creditCents)}`}
            mono
          />
        ) : null}
        <Row label={t('billing.receipt.amountPaid')} value={formatCents(order.amountCents)} mono />
        <Row label={t('billing.receipt.method')} value={t(PAY_TYPE_KEYS[order.payType])} />
        {view.tradeNo === null ? null : (
          <Row label={t('billing.receipt.tradeNo')} value={view.tradeNo} mono />
        )}
        <Row label={t('billing.receipt.paidAt')} value={formatEpochDateTime(order.paidAt)} mono />
        <Row label={t('billing.receipt.status')} value={t(ORDER_STATUS_KEYS[order.status])} />
      </dl>
      {view.isRefunded ? (
        <p className="mt-3 text-xs leading-5 text-muted" data-testid="receipt-refund-note">
          {order.refundedAt === null
            ? t('billing.receipt.refunded')
            : t('billing.receipt.refundedAt', { time: formatEpochDateTime(order.refundedAt) })}{' '}
          {t('billing.receipt.refundNote')}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A receipt in a dialog, printable as one A4 page. It is its own portal layer marked
 * `data-print-root`: the print stylesheet hides everything else on the page (the dialog is a
 * sibling of the page root, so no `print:` variant inside it could do that), and the backdrop
 * and buttons carry `data-print-hide`.
 */
export function ReceiptDialog({ order, onClose }: ReceiptDialogProps): ReactNode {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  useDialogBehavior(order !== null, panelRef, onClose);
  if (order === null || typeof document === 'undefined') return null;
  return createPortal(
    <div
      data-print-root
      className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto p-4 sm:items-center"
    >
      <div
        aria-hidden="true"
        data-print-hide
        onClick={onClose}
        className="fixed inset-0 bg-[color:var(--overlay)] backdrop-blur-[2px] animate-fade-in"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={
          'relative z-10 my-auto w-full max-w-md rounded-card border border-border bg-surface ' +
          'shadow-pop animate-scale-in'
        }
      >
        <ReceiptBody order={order} titleId={titleId} />
        <div
          data-print-hide
          className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3"
        >
          <Button variant="secondary" size="sm" onClick={onClose}>
            <X size={14} aria-hidden="true" />
            {t('billing.receipt.close')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              window.print();
            }}
          >
            <Printer size={14} aria-hidden="true" />
            {t('billing.receipt.print')}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
