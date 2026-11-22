'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import {
  markAdminOrderRefunded,
  type AdminOrderRow,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import { formatCents } from '@/components/console/billing/billing-format';
import { NOTE_MAX_LENGTH } from '@/components/console/subscriptions/subscription-form';
import { useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface RefundDialogProps {
  /** The paid order to record a refund for; `null` keeps the dialog closed. */
  order: AdminOrderRow | null;
  onClose: () => void;
  onRefunded: (order: AdminOrderRow) => void;
}

/**
 * "Mark as refunded": bookkeeping only. The dialog says so plainly - the money has to be
 * returned in the ZPay merchant console - and offers to end the member's subscription in the
 * same step (the server only does that when this was their latest paid order).
 */
export function RefundDialog({ order, onClose, onRefunded }: RefundDialogProps): ReactNode {
  const { t } = useI18n();
  const [revoke, setRevoke] = useState(false);
  const [note, setNote] = useState('');
  const action = useAsyncAction();
  useSessionExpiryRedirect(action.error);
  const orderId = order?.id ?? null;
  useEffect(() => {
    setRevoke(false);
    setNote('');
    action.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const submit = (): void => {
    if (order === null) return;
    const trimmed = note.trim();
    void action
      .run(() =>
        markAdminOrderRefunded(order.id, {
          revokeSubscription: revoke,
          note: trimmed.length > 0 ? trimmed : undefined,
        }),
      )
      .then((updated) => {
        if (updated !== null) onRefunded(updated);
      });
  };

  return (
    <Modal
      open={order !== null}
      onClose={onClose}
      title={t('billing.admin.refund.title')}
      description={t('billing.admin.refund.body')}
      busy={action.pending}
      error={action.error ? describeBillingError(t, action.error) : null}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={action.pending}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={submit}
            loading={action.pending}
            loadingLabel={t('common.state.working')}
          >
            {t('billing.admin.refund.confirm')}
          </Button>
        </>
      }
    >
      {order === null ? null : (
        <div className="space-y-3">
          <p className="mono text-xs text-muted">
            {order.outTradeNo} {'·'} {formatCents(order.amountCents)}
          </p>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
            <Checkbox
              checked={revoke}
              onCheckedChange={setRevoke}
              label={t('billing.admin.refund.revoke')}
              disabled={action.pending}
            />
            {t('billing.admin.refund.revoke')}
          </label>
          <Field label={t('billing.admin.form.note')}>
            <Input
              maxLength={NOTE_MAX_LENGTH}
              value={note}
              disabled={action.pending}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
