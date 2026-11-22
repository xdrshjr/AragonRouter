'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  isAbortError,
  listUsers,
  type AdminSubscriptionRow,
} from '@/components/console/api';
import type { UserPublic } from '@/components/console/types';
import { useDebouncedValue } from '@/components/console/agent/use-agent-query';
import { SearchResults } from '@/components/console/subscriptions/GrantUserList';
import { SubscriptionEditForm } from '@/components/console/subscriptions/SubscriptionEditForm';
import { SEARCH_DEBOUNCE_MS } from '@/components/console/subscriptions/subscription-filters';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GrantDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after the grant succeeded, with the new subscription. */
  onGranted: (row: AdminSubscriptionRow) => void;
}

/** How many matches the picker lists; the operator narrows the search instead of paging. */
const PICKER_LIMIT = 8;

/** A member as the free row the grant form starts from (they have no subscription yet). */
export function freeRowOf(user: UserPublic): AdminSubscriptionRow {
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    accountStatus: user.status,
    planId: 'free',
    status: 'free',
    source: null,
    periodStart: null,
    periodEnd: null,
    daysLeft: null,
    usage: { requests: 0, tokens: 0 },
    limits: { requests: 0, tokens: 0, rpm: 0, keys: 0, mediaQuotaPct: 100 },
  };
}

function useUserSearch(open: boolean, text: string): { users: UserPublic[]; loading: boolean } {
  const settled = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    listUsers({ search: settled, role: 'member', limit: PICKER_LIMIT }, controller.signal)
      .then((page) => {
        setUsers(page.data);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setUsers([]);
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [open, settled]);
  return { users, loading };
}

/**
 * "Grant a subscription": find a member, then choose the plan and the end date (or "never
 * expires"). An administrator is not billable and is never offered; granting to someone who
 * already has a subscription is refused by the server and explained in the form.
 */
export function GrantDialog({ open, onClose, onGranted }: GrantDialogProps): ReactNode {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<UserPublic | null>(null);
  const { users, loading } = useUserSearch(open && picked === null, text);
  useEffect(() => {
    if (!open) {
      setText('');
      setPicked(null);
    }
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('billing.admin.grant.title')}
      description={t('billing.admin.grant.description')}
      size="md"
    >
      {picked === null ? (
        <div className="space-y-3">
          <Input
            type="search"
            aria-label={t('billing.admin.grant.searchLabel')}
            placeholder={t('billing.admin.filter.searchPlaceholder')}
            leading={<Search size={14} aria-hidden="true" />}
            value={text}
            autoFocus
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          {loading && users.length === 0 ? (
            <LoadingBlock label={t('billing.admin.table.loading')} />
          ) : (
            <SearchResults users={users} onPick={setPicked} />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="mono min-w-0 truncate text-sm text-text">{picked.username}</p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setPicked(null);
              }}
            >
              {t('billing.admin.grant.change')}
            </Button>
          </div>
          <SubscriptionEditForm row={freeRowOf(picked)} mode="grant" onSaved={onGranted} />
        </div>
      )}
    </Modal>
  );
}
