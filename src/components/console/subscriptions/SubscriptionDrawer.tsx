'use client';

import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import {
  getAdminSubscription,
  isUnauthorized,
  revokeAdminSubscription,
  updateAdminSubscription,
  type AdminSubscriptionDetail,
} from '@/components/console/api';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  ORDER_STATUS_KEYS,
  ORDER_STATUS_TONES,
  STATUS_KEYS,
  STATUS_TONES,
  describeBillingError,
  displayStatusOf,
} from '@/components/console/billing/billing-copy';
import {
  formatCents,
  formatEpochDate,
  formatEpochDateTime,
  formatTokenCount,
  pickLocalized,
} from '@/components/console/billing/billing-format';
import { PlanBadge } from '@/components/console/billing/PlanBadge';
import { UsageMeter } from '@/components/console/billing/UsageMeter';
import {
  eventKindLabel,
  eventTone,
  unresolvedOrderIds,
} from '@/components/console/subscriptions/event-copy';
import { SubscriptionEditForm } from '@/components/console/subscriptions/SubscriptionEditForm';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SubscriptionDrawerProps {
  /** The account to manage; `null` keeps the drawer closed. */
  userId: string | null;
  onClose: () => void;
  /** Called after any change, so the lists behind the drawer read again. */
  onChanged: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <section className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="label-caps">{title}</h3>
      {children}
    </section>
  );
}

function Summary({ detail }: { detail: AdminSubscriptionDetail }): ReactNode {
  const { t } = useI18n();
  const { subscription: row, usage, limits } = detail;
  const status = displayStatusOf({
    status: row.status,
    source: row.source,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    daysLeft: row.daysLeft,
    pricePaidCents: 0,
  });
  const end =
    row.planId === 'free'
      ? t('billing.admin.drawer.noSubscription')
      : row.periodEnd === null
        ? t('billing.admin.table.never')
        : formatEpochDate(row.periodEnd);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PlanBadge planId={row.planId} />
        <Badge tone={STATUS_TONES[status]} dot>
          {t(STATUS_KEYS[status])}
        </Badge>
        <span className="mono tabular text-xs text-muted">{end}</span>
      </div>
      <UsageMeter
        label={t('billing.meter.requests')}
        used={usage.requests}
        limit={limits.requests}
      />
      <UsageMeter
        label={t('billing.meter.tokens')}
        used={usage.inputTokens + usage.outputTokens}
        limit={limits.tokens}
        format={formatTokenCount}
      />
      <UsageMeter label={t('billing.meter.keys')} used={usage.activeKeys} limit={limits.keys} />
    </div>
  );
}

interface HistoryProps {
  detail: AdminSubscriptionDetail;
  onResolve: (orderId: string) => void;
}

function OrderList({ detail, onResolve }: HistoryProps): ReactNode {
  const { t, locale } = useI18n();
  const stuck = unresolvedOrderIds(detail.events);
  if (detail.orders.length === 0) {
    return <p className="text-xs text-muted">{t('billing.admin.drawer.noOrders')}</p>;
  }
  return (
    <ul className="space-y-1.5">
      {detail.orders.map((order) => (
        <li
          key={order.id}
          className="flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="min-w-0 truncate text-text">
            {t('billing.order.planTimes', {
              plan: pickLocalized(order.planName, locale),
              count: order.periods,
            })}
          </span>
          <span className="flex items-center gap-2">
            <span className="mono tabular text-muted">{formatCents(order.amountCents)}</span>
            <Badge tone={ORDER_STATUS_TONES[order.status]}>
              {t(ORDER_STATUS_KEYS[order.status])}
            </Badge>
            {stuck.includes(order.id) ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onResolve(order.id);
                }}
              >
                {t('billing.admin.drawer.resolve')}
              </Button>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function EventList({ detail }: { detail: AdminSubscriptionDetail }): ReactNode {
  const { t } = useI18n();
  if (detail.events.length === 0) {
    return <p className="text-xs text-muted">{t('billing.admin.drawer.noEvents')}</p>;
  }
  return (
    <ul className="space-y-2">
      {detail.events.map((event) => (
        <li key={event.id} className="space-y-0.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={eventTone(event.kind)}>{eventKindLabel(t, event.kind)}</Badge>
            <span className="mono tabular text-muted">
              {formatEpochDateTime(event.createdAt)}
            </span>
          </div>
          <p className="break-words text-muted">
            {event.actor}
            {event.detail === null ? '' : ` · ${event.detail}`}
          </p>
        </li>
      ))}
    </ul>
  );
}

function History({ detail, onResolve }: HistoryProps): ReactNode {
  const { t } = useI18n();
  return (
    <>
      <Section title={t('billing.admin.drawer.orders')}>
        <OrderList detail={detail} onResolve={onResolve} />
      </Section>
      <Section title={t('billing.admin.drawer.events')}>
        <EventList detail={detail} />
      </Section>
    </>
  );
}

interface DrawerBodyProps {
  userId: string;
  onChanged: () => void;
  onClose: () => void;
}

function DrawerBody({ userId, onChanged, onClose }: DrawerBodyProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const query = useAdminQuery((signal) => getAdminSubscription(userId, signal), [userId]);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const revoke = useAsyncAction();
  const resolve = useAsyncAction();
  useSessionExpiryRedirect(query.error ?? revoke.error ?? resolve.error);
  const detail = query.data;

  const afterChange = (): void => {
    query.refresh();
    onChanged();
  };
  const doRevoke = (): void => {
    void revoke.run(() => revokeAdminSubscription(userId)).then((done) => {
      if (done === null) return;
      setConfirmRevoke(false);
      toast.push({ title: t('billing.admin.toast.revoked'), tone: 'warning' });
      onChanged();
      onClose();
    });
  };
  const doResolve = (orderId: string): void => {
    const patch = { resolveOrderId: orderId };
    void resolve.run(() => updateAdminSubscription(userId, patch)).then((done) => {
      if (done === null) return;
      toast.push({ title: t('billing.admin.toast.resolved'), tone: 'success' });
      afterChange();
    });
  };

  if (query.error !== null && !isUnauthorized(query.error)) {
    return (
      <ErrorState
        compact
        message={describeBillingError(t, query.error)}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('billing.page.retry')}
          </Button>
        }
      />
    );
  }
  if (detail === null) return <LoadingBlock label={t('billing.admin.drawer.loading')} />;
  const row = detail.subscription;
  const isFree = row.planId === 'free';
  return (
    <div className="space-y-4">
      <p className="mono text-xs text-muted">{row.username}</p>
      <Summary detail={detail} />
      <Section title={isFree ? t('billing.admin.grant.title') : t('billing.admin.drawer.edit')}>
        {row.role === 'admin' ? (
          <p className="text-xs leading-5 text-muted">{t('billing.error.adminNotBillable')}</p>
        ) : (
          <SubscriptionEditForm
            key={`${row.userId}:${row.planId}:${row.periodEnd ?? 'never'}`}
            row={row}
            mode={isFree ? 'grant' : 'edit'}
            onSaved={() => {
              toast.push({ title: t('billing.admin.toast.saved'), tone: 'success' });
              afterChange();
            }}
          />
        )}
      </Section>
      <History detail={detail} onResolve={doResolve} />
      {resolve.error === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {describeBillingError(t, resolve.error)}
        </p>
      )}
      {isFree ? null : (
        <Section title={t('billing.admin.drawer.danger')}>
          <p className="text-xs leading-5 text-muted">{t('billing.admin.drawer.revokeHint')}</p>
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              revoke.reset();
              setConfirmRevoke(true);
            }}
          >
            {t('billing.admin.drawer.revoke')}
          </Button>
        </Section>
      )}
      <ConfirmDialog
        open={confirmRevoke}
        title={t('billing.admin.drawer.revokeTitle', { user: row.username })}
        description={t('billing.admin.drawer.revokeBody')}
        confirmLabel={t('billing.admin.drawer.revoke')}
        destructive
        busy={revoke.pending}
        error={revoke.error ? describeBillingError(t, revoke.error) : null}
        onConfirm={doRevoke}
        onCancel={() => {
          setConfirmRevoke(false);
        }}
      />
    </div>
  );
}

/**
 * One account's subscription in a right-hand drawer (spec 9.2): summary and usage, the
 * grant / edit form, the account's orders and audit events, and the revoke action behind a
 * confirmation. The same drawer opens from the subscription table and from the account list.
 */
export function SubscriptionDrawer({
  userId,
  onClose,
  onChanged,
}: SubscriptionDrawerProps): ReactNode {
  const { t } = useI18n();
  return (
    <Drawer
      open={userId !== null}
      onClose={onClose}
      title={t('billing.admin.drawer.title')}
      description={t('billing.admin.drawer.description')}
      className="sm:w-[34rem]"
    >
      {userId === null ? null : (
        <DrawerBody userId={userId} onChanged={onChanged} onClose={onClose} />
      )}
    </Drawer>
  );
}
