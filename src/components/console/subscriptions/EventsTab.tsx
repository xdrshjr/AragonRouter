'use client';

import { useState, type ReactNode } from 'react';
import { History } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import {
  BILLING_EVENT_KINDS,
  listBillingEvents,
  type BillingEventView,
} from '@/components/console/api';
import { describeBillingError } from '@/components/console/billing/billing-copy';
import { formatEpochDateTime } from '@/components/console/billing/billing-format';
import { usePagedList } from '@/components/console/intelligence/use-paged-list';
import {
  EVENT_KIND_KEYS,
  eventKindLabel,
  eventTone,
} from '@/components/console/subscriptions/event-copy';
import {
  EMPTY_EVENT_FILTERS,
  toEventsQuery,
  type EventFilters,
} from '@/components/console/subscriptions/subscription-filters';
import { useI18n } from '@/i18n/LocaleProvider';

export interface EventsTabProps {
  version: number;
}

function planChange(event: BillingEventView): string {
  if (event.fromPlan !== null && event.toPlan !== null) {
    return `${event.fromPlan} → ${event.toPlan}`;
  }
  return event.toPlan ?? event.fromPlan ?? '—';
}

/**
 * The audit timeline: every subscription, order and configuration event, newest first, filtered
 * by kind and paged by cursor. Details are already scrubbed by the server (no secrets, no
 * message content); the actor says who did it - the member, an administrator, ZPay or the system.
 */
export function EventsTab({ version }: EventsTabProps): ReactNode {
  const { t } = useI18n();
  const [filters, setFilters] = useState<EventFilters>(EMPTY_EVENT_FILTERS);
  const list = usePagedList(
    (cursor, signal) => listBillingEvents(toEventsQuery(filters, cursor), signal),
    `${filters.kind}:${version}`,
  );
  const kindOptions = [
    { value: '', label: t('billing.admin.events.anyKind') },
    ...BILLING_EVENT_KINDS.map((kind) => ({ value: kind, label: t(EVENT_KIND_KEYS[kind]) })),
  ];
  return (
    <div className="space-y-3">
      <Select
        block={false}
        aria-label={t('billing.admin.events.kind')}
        value={filters.kind}
        options={kindOptions}
        onChange={(event) => {
          setFilters({ kind: event.target.value });
        }}
      />
      <Card flush className="overflow-hidden">
        {list.error !== null && list.rows.length === 0 ? (
          <div className="p-4">
            <ErrorState
              message={describeBillingError(t, list.error)}
              action={
                <Button size="sm" variant="secondary" onClick={list.refresh}>
                  {t('billing.page.retry')}
                </Button>
              }
            />
          </div>
        ) : list.loading && list.rows.length === 0 ? (
          <LoadingBlock label={t('billing.admin.table.loading')} />
        ) : list.rows.length === 0 ? (
          <EmptyState
            compact
            icon={<History size={18} aria-hidden="true" />}
            title={t('billing.admin.events.emptyTitle')}
          />
        ) : (
          <Table minWidth={820} caption={t('billing.admin.tabs.events')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('billing.orders.colTime')}</TableHead>
                <TableHead>{t('billing.admin.events.colKind')}</TableHead>
                <TableHead>{t('billing.admin.table.user')}</TableHead>
                <TableHead>{t('billing.admin.events.colPlans')}</TableHead>
                <TableHead>{t('billing.admin.events.colActor')}</TableHead>
                <TableHead>{t('billing.admin.events.colDetail')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.map((event) => (
                <TableRow key={event.id} hover>
                  <TableCell className="mono tabular whitespace-nowrap text-xs text-muted">
                    {formatEpochDateTime(event.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Badge tone={eventTone(event.kind)}>{eventKindLabel(t, event.kind)}</Badge>
                  </TableCell>
                  <TableCell className="mono max-w-[10rem] truncate text-xs">
                    {event.username ?? '—'}
                  </TableCell>
                  <TableCell className="mono whitespace-nowrap text-xs text-muted">
                    {planChange(event)}
                  </TableCell>
                  <TableCell className="mono whitespace-nowrap text-xs text-muted">
                    {event.actor}
                  </TableCell>
                  <TableCell className="max-w-[18rem] break-words text-xs text-muted">
                    {event.detail ?? '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {list.hasMore ? (
          <div className="flex justify-end border-t border-border px-4 py-3">
            <Button
              size="sm"
              variant="secondary"
              onClick={list.loadMore}
              loading={list.loadingMore}
              loadingLabel={t('common.state.loading')}
            >
              {t('billing.admin.loadMore')}
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
