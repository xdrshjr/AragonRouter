'use client';

import { Search } from 'lucide-react';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { listAgentUsers, setAgentUserDisabled } from '@/components/console/api';
import { TIER_KEYS } from '@/components/console/intelligence/intelligence-copy';
import type { AdminUserRow } from '@/components/console/intelligence/intelligence-types';
import { UserDrawer } from '@/components/console/intelligence/UserDrawer';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { usePagedList } from '@/components/console/intelligence/use-paged-list';
import { formatNumber } from '@/components/console/format';
import { useNow } from '@/components/console/use-now';
import { formatRelativeIn } from '@/components/console/time-copy';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import { useI18n } from '@/i18n/LocaleProvider';

type Sort = 'activity' | 'genes' | 'memories';

/** Per-user totals and the pause switch; the drawer holds everything else. */
export function UsersTab(): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const now = useNow();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('activity');
  const q = useDeferredValue(search);
  const list = usePagedList(
    (cursor, signal) => listAgentUsers({ q, sort, cursor }, signal),
    `${q}|${sort}`,
  );
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const open = list.rows.find((row) => row.userId === openId) ?? null;

  async function toggle(row: AdminUserRow, enabled: boolean): Promise<void> {
    const patch = (disabledByAdmin: boolean) => {
      list.setRows((rows) =>
        rows.map((item) => (item.userId === row.userId ? { ...item, disabledByAdmin } : item)),
      );
    };
    patch(!enabled);
    setPending((current) => new Set(current).add(row.userId));
    try {
      await setAgentUserDisabled(row.userId, !enabled);
    } catch (cause) {
      patch(row.disabledByAdmin);
      toasts.failure(cause, 'intelligence.users.toggleFailed', { user: row.username });
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(row.userId);
        return next;
      });
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-5 text-muted">{t('intelligence.users.description')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[180px] flex-1 sm:max-w-xs">
          <Input
            aria-label={t('intelligence.users.search')}
            placeholder={t('intelligence.users.search')}
            leading={<Search size={13} aria-hidden="true" />}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        <Select
          aria-label={t('intelligence.users.sort')}
          value={sort}
          options={[
            { value: 'activity', label: t('intelligence.users.sortActivity') },
            { value: 'genes', label: t('intelligence.users.sortGenes') },
            { value: 'memories', label: t('intelligence.users.sortMemories') },
          ]}
          onChange={(event) => {
            setSort(event.target.value as Sort);
          }}
        />
      </div>
      {list.loading ? <LoadingBlock label={t('common.state.loading')} /> : null}
      {!list.loading && list.error && list.rows.length === 0 ? (
        <ErrorState
          title={t('intelligence.users.loadFailed')}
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
          title={t('intelligence.users.emptyTitle')}
          description={t('intelligence.users.emptyDescription')}
        />
      ) : null}
      {!list.loading && list.rows.length > 0 ? (
        <UserTable
          rows={list.rows}
          pending={pending}
          now={now}
          onToggle={(row, enabled) => {
            void toggle(row, enabled);
          }}
          onOpen={setOpenId}
        />
      ) : null}
      {list.hasMore ? (
        <Button size="sm" variant="secondary" loading={list.loadingMore} onClick={list.loadMore}>
          {t('intelligence.users.loadMore')}
        </Button>
      ) : null}
      <UserDrawer
        user={open}
        onClose={() => {
          setOpenId(null);
        }}
        onChanged={list.refresh}
      />
    </div>
  );
}

interface UserTableProps {
  rows: readonly AdminUserRow[];
  pending: ReadonlySet<string>;
  now: number;
  onToggle: (row: AdminUserRow, enabled: boolean) => void;
  onOpen: (userId: string) => void;
}

function UserTable({ rows, pending, now, onToggle, onOpen }: UserTableProps): ReactNode {
  const { t } = useI18n();
  return (
    <Table minWidth={640} caption={t('intelligence.users.title')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('intelligence.users.colUser')}</TableHead>
          <TableHead>{t('intelligence.users.colTier')}</TableHead>
          <TableHead align="right">{t('intelligence.users.colGenes')}</TableHead>
          <TableHead align="right">{t('intelligence.users.colMemories')}</TableHead>
          <TableHead align="right">{t('intelligence.users.colInbox')}</TableHead>
          <TableHead>{t('intelligence.users.colActivity')}</TableHead>
          <TableHead>{t('intelligence.users.colEnabled')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.userId} hover>
            <TableCell>
              <button
                type="button"
                aria-label={t('intelligence.users.openRow', { user: row.username })}
                onClick={() => {
                  onOpen(row.userId);
                }}
                className="block max-w-[200px] truncate text-left text-sm text-text hover:underline"
              >
                {row.displayName ?? row.username}
              </button>
              {row.disabledByAdmin ? (
                <Badge size="sm" tone="warning">
                  {t('intelligence.users.pausedBadge')}
                </Badge>
              ) : null}
            </TableCell>
            <TableCell>{t(TIER_KEYS[row.tier])}</TableCell>
            <TableCell numeric>{formatNumber(row.genes)}</TableCell>
            <TableCell numeric>{formatNumber(row.memories)}</TableCell>
            <TableCell numeric>{formatNumber(row.inbox)}</TableCell>
            <TableCell>
              <span className="text-xs text-muted">
                {row.lastRunAt === null
                  ? t('intelligence.users.never')
                  : formatRelativeIn(t, new Date(row.lastRunAt).toISOString(), now)}
              </span>
            </TableCell>
            <TableCell>
              <Switch
                size="sm"
                label={t('intelligence.users.switchAria', { user: row.username })}
                checked={!row.disabledByAdmin}
                pending={pending.has(row.userId)}
                onCheckedChange={(enabled) => {
                  onToggle(row, enabled);
                }}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
