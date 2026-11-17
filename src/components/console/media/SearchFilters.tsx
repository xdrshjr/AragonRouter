'use client';

import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import { FILTER_GROUP_KEYS, filterValueLabel } from '@/components/console/media/media-copy';
import {
  SEARCH_FILTER_GROUPS,
  filterOptions,
  type FilterGroup,
  type SearchFilters,
} from '@/components/console/media/studio-forms';
import type { SearchLimits } from '@/components/console/media/studio-limits';
import type { SearchKind } from '@/components/console/api';
import { useI18n } from '@/i18n/LocaleProvider';

interface ChipProps {
  label: string;
  isActive: boolean;
  onClick: () => void;
}

function Chip({ label, isActive, onClick }: ChipProps): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={onClick}
      className={cn(
        'h-7 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium',
        'transition-colors duration-150 ease-console',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1',
        'focus-visible:outline-brand',
        isActive
          ? 'border-brand bg-[color:var(--brand-soft)] text-text'
          : 'border-border-strong bg-surface-2 text-muted hover:text-text',
      )}
    >
      {label}
    </button>
  );
}

export interface SearchFilterBarProps {
  kind: SearchKind;
  limits: SearchLimits;
  filters: SearchFilters;
  onChange: (group: FilterGroup, value: string | undefined) => void;
}

/**
 * The filter chips of the selected kind. Which groups appear and which values each offers come
 * from the capability's `limits` alone, so a filter the server stops offering disappears and a
 * new one shows up (under its raw name until the dictionary learns it). A pressed chip is marked
 * with `aria-pressed`, so the state is not colour alone.
 */
export function SearchFilterBar({
  kind,
  limits,
  filters,
  onChange,
}: SearchFilterBarProps): ReactNode {
  const { t } = useI18n();
  const groups = SEARCH_FILTER_GROUPS[kind].filter(
    (group) => filterOptions(group, limits).length > 0,
  );
  if (groups.length === 0) return null;
  return (
    <div className="space-y-2" aria-label={t('media.search.filtersLabel')} role="group">
      {groups.map((group) => (
        <div
          key={group}
          role="group"
          aria-label={t(FILTER_GROUP_KEYS[group])}
          className="space-y-1"
        >
          <p className="label-caps">{t(FILTER_GROUP_KEYS[group])}</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip
              label={t('media.search.any')}
              isActive={filters[group] === undefined}
              onClick={() => onChange(group, undefined)}
            />
            {filterOptions(group, limits).map((value) => (
              <Chip
                key={value}
                label={filterValueLabel(t, value)}
                isActive={filters[group] === value}
                onClick={() => onChange(group, value)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
