'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { LoadingBlock } from '@/components/ui/Spinner';
import { cn } from '@/components/ui/cn';
import { listKeys, listUsers } from '@/components/console/api';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export type ScopeType = 'user' | 'key';

/** One account or key the administrator can pick as the target of an override. */
export interface ScopeOption {
  id: string;
  label: string;
  hint: string | null;
}

const RESULT_LIMIT = 20;

/**
 * Accounts or keys matching `search`. Accounts are searched on the server; keys are listed
 * whole (there are few) and filtered here. Revoked keys are left out because a limit on one
 * can never be hit, and so are keys that belong to an account: their calls are charged to
 * the account, so the limit is set there.
 */
function useScopeOptions(scopeType: ScopeType, search: string) {
  const [settled, setSettled] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(search);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  const loader = useCallback(
    async (signal: AbortSignal): Promise<ScopeOption[]> => {
      if (scopeType === 'user') {
        const page = await listUsers({ search: settled, limit: RESULT_LIMIT }, signal);
        return page.data.map((user) => ({
          id: user.id,
          label: user.username,
          hint: user.displayName,
        }));
      }
      const needle = settled.toLowerCase();
      const keys = await listKeys(signal);
      return keys
        .filter((key) => key.revokedAt === null && key.ownerUserId === null)
        .filter((key) => needle === '' || key.name.toLowerCase().includes(needle))
        .slice(0, RESULT_LIMIT)
        .map((key) => ({ id: key.id, label: key.name, hint: key.ownerUsername ?? key.keyPrefix }));
    },
    [scopeType, settled],
  );
  return useAdminQuery(loader, [scopeType, settled]);
}

export interface ScopePickerProps {
  scopeType: ScopeType;
  value: ScopeOption | null;
  onChange: (option: ScopeOption) => void;
}

/** A searchable list of accounts or keys; the chosen one is marked and announced. */
export function ScopePicker({ scopeType, value, onChange }: ScopePickerProps): ReactNode {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const options = useScopeOptions(scopeType, search);
  const searchLabel = t(
    scopeType === 'user' ? 'capability.quotas.searchUsers' : 'capability.quotas.searchKeys',
  );
  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={search}
        aria-label={searchLabel}
        placeholder={searchLabel}
        leading={<Search size={14} aria-hidden="true" />}
        onChange={(event) => {
          setSearch(event.target.value);
        }}
      />
      {options.loading ? <LoadingBlock label={t('common.state.loading')} className="py-4" /> : null}
      {!options.loading && (options.data ?? []).length === 0 ? (
        <p className="text-xs text-muted">{t('capability.quotas.noResults')}</p>
      ) : null}
      <ul
        className="max-h-44 space-y-1 overflow-y-auto"
        aria-label={t('capability.quotas.results')}
      >
        {(options.data ?? []).map((option) => {
          const isChosen = option.id === value?.id;
          return (
            <li key={option.id}>
              <button
                type="button"
                aria-pressed={isChosen}
                onClick={() => {
                  onChange(option);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5',
                  'text-left text-xs transition-colors duration-150 ease-console',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                  'focus-visible:outline-brand',
                  isChosen
                    ? 'border-brand/60 bg-[color:var(--brand-soft)]'
                    : 'border-border-strong bg-surface-2 hover:border-text-muted',
                )}
              >
                <span className="mono truncate text-text">{option.label}</span>
                {option.hint ? <span className="truncate text-muted">{option.hint}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
