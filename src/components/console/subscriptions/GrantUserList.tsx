'use client';

import type { ReactNode } from 'react';
import type { UserPublic } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SearchResultsProps {
  users: readonly UserPublic[];
  onPick: (user: UserPublic) => void;
}

/** The matches of the grant dialog's search: one button per member, username first. */
export function SearchResults({ users, onPick }: SearchResultsProps): ReactNode {
  const { t } = useI18n();
  if (users.length === 0) {
    return (
      <p role="status" className="py-4 text-center text-xs text-muted">
        {t('billing.admin.grant.noMatches')}
      </p>
    );
  }
  return (
    <ul
      aria-label={t('billing.admin.grant.results')}
      className={
        'max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border'
      }
    >
      {users.map((user) => (
        <li key={user.id}>
          <button
            type="button"
            onClick={() => {
              onPick(user);
            }}
            className={
              'flex w-full items-center justify-between gap-3 px-3 py-2 text-left ' +
              'hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 ' +
              'focus-visible:-outline-offset-2 focus-visible:outline-brand'
            }
          >
            <span className="mono min-w-0 truncate text-xs text-text">{user.username}</span>
            <span className="min-w-0 truncate text-[11px] text-muted">
              {user.displayName ?? ''}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
