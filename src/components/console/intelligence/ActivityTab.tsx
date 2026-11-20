'use client';

import { useState, type ReactNode } from 'react';
import { listAdminAgentRuns } from '@/components/console/api';
import {
  KIND_KEYS,
  STATUS_KEYS,
  STATUS_TONES,
} from '@/components/console/intelligence/intelligence-copy';
import {
  RUN_KINDS,
  RUN_STATUSES,
  type AdminRun,
  type RunKind,
  type RunStatus,
} from '@/components/console/intelligence/intelligence-types';
import { usePagedList } from '@/components/console/intelligence/use-paged-list';
import { formatLatency, formatNumber } from '@/components/console/format';
import { useNow } from '@/components/console/use-now';
import { formatRelativeIn } from '@/components/console/time-copy';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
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
import { useI18n } from '@/i18n/LocaleProvider';

const ALL = 'all';

/** Site-wide activity. Rows carry ids, counts and codes only: never conversation content. */
export function ActivityTab(): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const [kind, setKind] = useState<RunKind | typeof ALL>(ALL);
  const [status, setStatus] = useState<RunStatus | typeof ALL>(ALL);
  const list = usePagedList(
    (cursor, signal) =>
      listAdminAgentRuns(
        {
          kind: kind === ALL ? null : kind,
          status: status === ALL ? null : status,
          cursor,
        },
        signal,
      ),
    `${kind}|${status}`,
  );
  return (
    <div className="space-y-3">
      <p className="text-xs leading-5 text-muted">{t('intelligence.activity.description')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('intelligence.activity.filterKind')}
          value={kind}
          options={[
            { value: ALL, label: t('intelligence.activity.allKinds') },
            ...RUN_KINDS.map((value) => ({ value, label: t(KIND_KEYS[value]) })),
          ]}
          onChange={(event) => {
            setKind(event.target.value as RunKind | typeof ALL);
          }}
        />
        <Select
          aria-label={t('intelligence.activity.filterStatus')}
          value={status}
          options={[
            { value: ALL, label: t('intelligence.activity.allStatuses') },
            ...RUN_STATUSES.map((value) => ({ value, label: t(STATUS_KEYS[value]) })),
          ]}
          onChange={(event) => {
            setStatus(event.target.value as RunStatus | typeof ALL);
          }}
        />
      </div>
      {list.loading ? <LoadingBlock label={t('common.state.loading')} /> : null}
      {!list.loading && list.error && list.rows.length === 0 ? (
        <ErrorState
          title={t('intelligence.activity.loadFailed')}
          message={list.error.message}
          action={
            <Button size="sm" variant="secondary" onClick={list.refresh}>
              {t('intelligence.page.retry')}
            </Button>
          }
        />
      ) : null}
      {!list.loading && !list.error && list.rows.length === 0 ? (
        <EmptyState
          title={t('intelligence.activity.emptyTitle')}
          description={t('intelligence.activity.emptyDescription')}
        />
      ) : null}
      {!list.loading && list.rows.length > 0 ? <RunTable rows={list.rows} now={now} /> : null}
      {list.hasMore ? (
        <Button size="sm" variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>
          {t('intelligence.activity.loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

function RunTable({ rows, now }: { rows: readonly AdminRun[]; now: number }): ReactNode {
  const { t } = useI18n();
  return (
    <Table minWidth={760} caption={t('intelligence.activity.title')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('intelligence.activity.colTime')}</TableHead>
          <TableHead>{t('intelligence.activity.colUser')}</TableHead>
          <TableHead>{t('intelligence.activity.colModel')}</TableHead>
          <TableHead>{t('intelligence.activity.colKind')}</TableHead>
          <TableHead>{t('intelligence.activity.colStatus')}</TableHead>
          <TableHead>{t('intelligence.activity.colReason')}</TableHead>
          <TableHead align="right">{t('intelligence.activity.colTokens')}</TableHead>
          <TableHead align="right">{t('intelligence.activity.colLatency')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const tokens =
            row.inputTokens === null && row.outputTokens === null
              ? null
              : (row.inputTokens ?? 0) + (row.outputTokens ?? 0);
          return (
            <TableRow key={row.id}>
              <TableCell>
                <span className="text-xs text-muted">
                  {formatRelativeIn(t, new Date(row.at).toISOString(), now)}
                </span>
              </TableCell>
              <TableCell>
                <span className="block max-w-[140px] truncate text-sm">
                  {row.username ?? row.userId ?? '—'}
                </span>
              </TableCell>
              <TableCell>
                <span className="block max-w-[180px] truncate font-mono text-xs">{row.model ?? '—'}</span>
              </TableCell>
              <TableCell>{t(KIND_KEYS[row.kind])}</TableCell>
              <TableCell>
                <Badge size="sm" tone={STATUS_TONES[row.status]}>
                  {t(STATUS_KEYS[row.status])}
                </Badge>
              </TableCell>
              <TableCell>
                <span className="font-mono text-xs text-muted">{row.reason ?? '—'}</span>
              </TableCell>
              <TableCell numeric>{tokens === null ? '—' : formatNumber(tokens)}</TableCell>
              <TableCell numeric>{formatLatency(row.latencyMs)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
