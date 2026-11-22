'use client';

import { useState, type ReactNode } from 'react';
import { Gift, Search, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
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
  PLAN_IDS,
  adminSubscriptionsExportUrl,
  listAdminSubscriptions,
  type AdminSubscriptionRow,
  type PlanId,
  type SubscriptionStatusFilter,
} from '@/components/console/api';
import { useDebouncedValue } from '@/components/console/agent/use-agent-query';
import {
  PLAN_KEYS,
  SOURCE_KEYS,
  STATUS_KEYS,
  STATUS_TONES,
  describeBillingError,
  displayStatusOf,
} from '@/components/console/billing/billing-copy';
import { formatEpochDate } from '@/components/console/billing/billing-format';
import { PlanBadge } from '@/components/console/billing/PlanBadge';
import { ExportCsvLink } from '@/components/console/subscriptions/ExportCsvLink';
import { MiniUsage } from '@/components/console/subscriptions/MiniUsage';
import {
  EMPTY_SUBSCRIPTION_FILTERS,
  SEARCH_DEBOUNCE_MS,
  SUBSCRIPTION_STATUS_FILTERS,
  hasSubscriptionFilters,
  subscriptionFilterKey,
  toSubscriptionsQuery,
  type SubscriptionFilters,
} from '@/components/console/subscriptions/subscription-filters';
import { usePagedList } from '@/components/console/intelligence/use-paged-list';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

const FILTER_STATUS_KEYS: Readonly<Record<SubscriptionStatusFilter, MessageKey>> = {
  active: 'billing.admin.filter.statusActive',
  expiring: 'billing.admin.filter.statusExpiring',
  permanent: 'billing.admin.filter.statusPermanent',
  expired: 'billing.admin.filter.statusExpired',
  free: 'billing.admin.filter.statusFree',
};

export interface SubscriptionsTabProps {
  /** Bumped by the panel after any change, so the list reads again. */
  version: number;
  /** Filters the tab starts with (the overview's "members at their limit" shortcut). */
  initialFilters?: SubscriptionFilters;
  onManage: (userId: string) => void;
  onGrant: () => void;
}

function FilterBar({
  filters,
  onChange,
  onGrant,
  exportHref,
}: {
  filters: SubscriptionFilters;
  onChange: (next: SubscriptionFilters) => void;
  onGrant: () => void;
  exportHref: string;
}): ReactNode {
  const { t } = useI18n();
  const planOptions = [
    { value: '', label: t('billing.admin.filter.anyPlan') },
    ...PLAN_IDS.map((id) => ({ value: id, label: t(PLAN_KEYS[id]) })),
  ];
  const statusOptions = [
    { value: '', label: t('billing.admin.filter.anyStatus') },
    ...SUBSCRIPTION_STATUS_FILTERS.map((id) => ({ value: id, label: t(FILTER_STATUS_KEYS[id]) })),
  ];
  const usageOptions = [
    { value: '', label: t('billing.filter.anyUsage') },
    { value: 'exhausted', label: t('billing.filter.usageExhausted') },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-full sm:w-64">
        <Input
          type="search"
          aria-label={t('billing.admin.filter.search')}
          placeholder={t('billing.admin.filter.searchPlaceholder')}
          leading={<Search size={14} aria-hidden="true" />}
          value={filters.q}
          onChange={(event) => {
            onChange({ ...filters, q: event.target.value });
          }}
        />
      </div>
      <Select
        block={false}
        aria-label={t('billing.admin.filter.plan')}
        value={filters.plan}
        options={planOptions}
        onChange={(event) => {
          onChange({ ...filters, plan: event.target.value as PlanId | '' });
        }}
      />
      <Select
        block={false}
        aria-label={t('billing.admin.filter.status')}
        value={filters.status}
        options={statusOptions}
        onChange={(event) => {
          onChange({ ...filters, status: event.target.value as SubscriptionStatusFilter | '' });
        }}
      />
      <Select
        block={false}
        aria-label={t('billing.filter.usage')}
        value={filters.usage ?? ''}
        options={usageOptions}
        onChange={(event) => {
          onChange({ ...filters, usage: event.target.value as 'exhausted' | '' });
        }}
      />
      <span className="ml-auto inline-flex flex-wrap items-center gap-2">
        <ExportCsvLink href={exportHref} />
        <Button
          size="sm"
          variant="primary"
          leftIcon={<Gift size={13} aria-hidden="true" />}
          onClick={onGrant}
        >
          {t('billing.admin.grant.open')}
        </Button>
      </span>
    </div>
  );
}

/** The end date column: a dash for the free plan, "never" for a permanent grant. */
function endText(t: Translate, row: AdminSubscriptionRow): string {
  if (row.planId === 'free') return '—';
  return row.periodEnd === null ? t('billing.admin.table.never') : formatEpochDate(row.periodEnd);
}

function SubscriptionRow({
  row,
  onManage,
}: {
  row: AdminSubscriptionRow;
  onManage: (userId: string) => void;
}): ReactNode {
  const { t } = useI18n();
  const status = displayStatusOf({
    status: row.status,
    source: row.source,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    daysLeft: row.daysLeft,
    pricePaidCents: 0,
  });
  return (
    <TableRow hover>
      <TableCell className="max-w-[14rem]">
        <span className="mono block truncate text-xs text-text" title={row.username}>
          {row.username}
        </span>
        {row.displayName === null ? null : (
          <span className="block truncate text-[11px] text-muted">{row.displayName}</span>
        )}
      </TableCell>
      <TableCell>
        {row.role === 'admin' ? (
          <Badge tone="brand">{t('billing.admin.table.exempt')}</Badge>
        ) : (
          <PlanBadge planId={row.planId} />
        )}
      </TableCell>
      <TableCell>
        <Badge tone={STATUS_TONES[status]} dot>
          {t(STATUS_KEYS[status])}
        </Badge>
      </TableCell>
      <TableCell className="text-xs text-muted">
        {row.source === null ? '—' : t(SOURCE_KEYS[row.source])}
      </TableCell>
      <TableCell className="mono tabular whitespace-nowrap text-xs">
        {endText(t, row)}
      </TableCell>
      <TableCell className="min-w-[9rem]">
        <MiniUsage used={row.usage.requests} limit={row.limits.requests} />
      </TableCell>
      <TableCell align="right">
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('billing.admin.table.manageAria', { user: row.username })}
          onClick={() => {
            onManage(row.userId);
          }}
        >
          {t('billing.admin.table.manage')}
        </Button>
      </TableCell>
    </TableRow>
  );
}

/**
 * The "Subscriptions" tab: every account with its plan, state, end date and request usage,
 * filtered by plan, state or name, paged by cursor, with the entry to grant a subscription and
 * to open one account's drawer.
 */
export function SubscriptionsTab({
  version,
  initialFilters = EMPTY_SUBSCRIPTION_FILTERS,
  onManage,
  onGrant,
}: SubscriptionsTabProps): ReactNode {
  const { t } = useI18n();
  const [filters, setFilters] = useState<SubscriptionFilters>(initialFilters);
  const settled = useDebouncedValue(filters, SEARCH_DEBOUNCE_MS);
  const list = usePagedList(
    (cursor, signal) => listAdminSubscriptions(toSubscriptionsQuery(settled, cursor), signal),
    `${subscriptionFilterKey(settled)}:${version}`,
  );
  const hasFilters = hasSubscriptionFilters(filters);
  return (
    <div className="space-y-3">
      <FilterBar
        filters={filters}
        onChange={setFilters}
        onGrant={onGrant}
        exportHref={adminSubscriptionsExportUrl(toSubscriptionsQuery(filters, null))}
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
            icon={<Users size={18} aria-hidden="true" />}
            title={t('billing.admin.table.emptyTitle')}
            description={hasFilters ? t('billing.admin.table.emptyFiltered') : undefined}
            action={
              hasFilters ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setFilters(EMPTY_SUBSCRIPTION_FILTERS);
                  }}
                >
                  {t('billing.admin.filter.clear')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table minWidth={860} caption={t('billing.admin.tabs.subscriptions')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('billing.admin.table.user')}</TableHead>
                <TableHead>{t('billing.admin.table.plan')}</TableHead>
                <TableHead>{t('billing.admin.table.status')}</TableHead>
                <TableHead>{t('billing.admin.table.source')}</TableHead>
                <TableHead>{t('billing.admin.table.ends')}</TableHead>
                <TableHead>{t('billing.admin.table.usage')}</TableHead>
                <TableHead align="right">{t('billing.admin.table.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.map((row) => (
                <SubscriptionRow key={row.userId} row={row} onManage={onManage} />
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
