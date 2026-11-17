'use client';

import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { cn } from '@/components/ui/cn';
import type { CredentialSummaryDto } from '@/components/console/capability-types';
import {
  CREDENTIAL_FILTERS,
  countForFilter,
  type CredentialFilter,
} from '@/components/console/capabilities/capability-state';
import { CREDENTIAL_FILTER_KEYS } from '@/components/console/capabilities/capability-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CredentialFilterBarProps {
  summary: CredentialSummaryDto | null;
  filter: CredentialFilter;
  search: string;
  onFilterChange: (filter: CredentialFilter) => void;
  onSearchChange: (search: string) => void;
}

/**
 * The filter strip of a pool: one chip per state with its count (from the counters of the
 * whole pool, so a chip never reads zero just because another filter is on) and a search box.
 */
export function CredentialFilterBar({
  summary,
  filter,
  search,
  onFilterChange,
  onSearchChange,
}: CredentialFilterBarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label={t('capability.credential.filterLabel')}
        className="flex flex-wrap gap-1.5"
      >
        {CREDENTIAL_FILTERS.map((name) => {
          const isActive = name === filter;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                onFilterChange(name);
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium',
                'transition-colors duration-150 ease-console',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                'focus-visible:outline-brand',
                isActive
                  ? 'border-brand/50 bg-[color:var(--brand-soft)] text-text'
                  : 'border-border-strong bg-surface-2 text-muted hover:text-text',
              )}
            >
              {t(CREDENTIAL_FILTER_KEYS[name])}
              <span className="tabular text-muted">
                {summary === null ? '—' : countForFilter(summary, name)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="min-w-[10rem] flex-1 sm:max-w-xs">
        <Input
          type="search"
          value={search}
          aria-label={t('capability.credential.search')}
          placeholder={t('capability.credential.searchPlaceholder')}
          leading={<Search size={14} aria-hidden="true" />}
          onChange={(event) => {
            onSearchChange(event.target.value);
          }}
        />
      </div>
    </div>
  );
}
