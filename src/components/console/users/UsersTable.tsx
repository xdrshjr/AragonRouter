'use client';

import type { ReactNode } from 'react';
import { KeyRound, Trash2, UserCog, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from '@/components/ui/Table';
import { PlanBadge } from '@/components/console/billing/PlanBadge';
import { formatDateTime } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import type { PlanId } from '@/components/console/api';
import type { UserPublic } from '@/components/console/types';
import {
  readTier,
  roleLabel,
  statusLabel,
  tierLabel,
  tierTone,
} from '@/components/console/users/user-copy';
import { planOfUser, type UserPlans } from '@/components/console/users/use-user-plans';

export interface UsersTableProps {
  rows: readonly UserPublic[];
  /** The signed-in administrator, so their own row can be labelled. */
  currentUserId: string | null;
  onEdit: (row: UserPublic) => void;
  onResetPassword: (row: UserPublic) => void;
  onDelete: (row: UserPublic) => void;
  /**
   * Who is on which subscription plan (the "Plan" column). Omitted or `null` while unknown:
   * the column then shows a dash rather than guessing.
   */
  plans?: UserPlans | null;
}

/**
 * The account table.
 *
 * Presentational on purpose: it owns no request and no state, so both the live panel
 * and `tests/ui/users-panel.test.tsx` render the same markup, and a row
 * button can only ever call back into the panel that decided what the click means.
 */
export function UsersTable({
  rows,
  currentUserId,
  onEdit,
  onResetPassword,
  onDelete,
  plans = null,
}: UsersTableProps): ReactNode {
  // One clock for the whole table: a timer per row would mean a timer per account.
  const now = useNow();
  return (
    <Table minWidth={1160} caption="Console accounts">
      <TableHeader>
        <TableRow>
          <TableHead>Username</TableHead>
          <TableHead>Display name</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Tier</TableHead>
          <TableHead>Last sign-in</TableHead>
          <TableHead>Created</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={9}>
            <EmptyState
              compact
              icon={<Users size={18} aria-hidden="true" />}
              title="No accounts match this view"
              description="Clear the filters, or create an account to let somebody else sign in."
            />
          </TableMessage>
        ) : (
          rows.map((row) => (
            <UserRow
              key={row.id}
              row={row}
              now={now}
              isSelf={currentUserId !== null && row.id === currentUserId}
              plans={plans}
              onEdit={onEdit}
              onResetPassword={onResetPassword}
              onDelete={onDelete}
            />
          ))
        )}
      </TableBody>
    </Table>
  );
}

interface UserRowProps {
  row: UserPublic;
  /** Shared wall clock: the table owns the only timer. */
  now: number;
  isSelf: boolean;
  plans: UserPlans | null;
  onEdit: (row: UserPublic) => void;
  onResetPassword: (row: UserPublic) => void;
  onDelete: (row: UserPublic) => void;
}

function UserRow({
  row,
  now,
  isSelf,
  plans,
  onEdit,
  onResetPassword,
  onDelete,
}: UserRowProps): ReactNode {
  const { t } = useI18n();
  return (
    <TableRow hover>
      <TableCell className="max-w-[14rem]">
        <span className="flex items-center gap-1.5">
          <span className="mono truncate text-xs text-text" title={row.username}>
            {row.username}
          </span>
          {isSelf ? <Badge tone="info">you</Badge> : null}
        </span>
      </TableCell>
      <TableCell className="max-w-[14rem]">
        {row.displayName ? (
          <span className="block truncate text-text" title={row.displayName}>
            {row.displayName}
          </span>
        ) : (
          <span className="text-xs text-muted">—</span>
        )}
      </TableCell>
      <TableCell>
        <Badge tone={row.role === 'admin' ? 'brand' : 'neutral'}>{roleLabel(row.role)}</Badge>
      </TableCell>
      <TableCell>
        <Badge tone={row.status === 'active' ? 'success' : 'danger'} dot>
          {statusLabel(row.status)}
        </Badge>
      </TableCell>
      <TableCell>
        {/* C-TIER: the plan the account's keys are held to. An administrator is
            unrestricted whatever it says, so the stored plan is shown for admins too
            (it must survive a demotion). */}
        <Badge tone={tierTone(readTier(row.tier))}>{tierLabel(readTier(row.tier))}</Badge>
      </TableCell>
      <TableCell>
        {/* The subscription plan is the source of the tier above (spec 5.4); an administrator
            is not billable, so it has no plan to show. */}
        <PlanCell role={row.role} planId={planOfUser(plans, row.id)} />
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted" title={row.lastLoginAt ?? undefined}>
        {row.lastLoginAt
          ? formatRelativeIn(t, row.lastLoginAt, now)
          : t('common.state.never')}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted" title={row.createdAt}>
        {formatDateTime(row.createdAt)}
      </TableCell>
      <TableCell align="right">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Edit ${row.username}`}
            leftIcon={<UserCog size={13} aria-hidden="true" />}
            onClick={() => onEdit(row)}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Reset the password of ${row.username}`}
            leftIcon={<KeyRound size={13} aria-hidden="true" />}
            onClick={() => onResetPassword(row)}
          >
            Reset
          </Button>
          <Button
            variant="danger"
            size="sm"
            aria-label={`Delete ${row.username}`}
            leftIcon={<Trash2 size={13} aria-hidden="true" />}
            onClick={() => onDelete(row)}
          >
            Delete
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

interface PlanCellProps {
  role: UserPublic['role'];
  planId: PlanId | null;
}

function PlanCell({ role, planId }: PlanCellProps): ReactNode {
  if (role === 'admin') return <span className="text-xs text-muted">{'—'}</span>;
  return planId === null ? (
    <span className="text-xs text-muted">{'—'}</span>
  ) : (
    <PlanBadge planId={planId} />
  );
}
