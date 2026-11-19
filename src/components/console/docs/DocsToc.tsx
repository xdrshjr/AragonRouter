'use client';

import { useId } from 'react';
import { Search } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { cn } from '@/components/ui/cn';
import type { DocSection } from '@/shared/api-docs/types';

/** Search only filters the directory; all reference sections remain readable. */
export function DocsToc({
  sections, matchedIds, activeSectionId, query, onQueryChange, onNavigate,
}: {
  sections: readonly DocSection[]; matchedIds: readonly string[]; activeSectionId: string;
  query: string; onQueryChange: (query: string) => void; onNavigate: (id: string) => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const visible = sections.filter((section) => matchedIds.includes(section.id));
  return <nav aria-label={t('docs.toc')} className="min-w-0">
    <label htmlFor={inputId} className="sr-only">{t('docs.search')}</label>
    <div className="relative">
      <Search size={13} aria-hidden="true" className="absolute left-2 top-2.5 text-muted" />
      <input id={inputId} type="search" value={query} maxLength={100}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && query) {
            event.preventDefault();
            event.stopPropagation();
            onQueryChange('');
          }
        }}
        placeholder={t('docs.searchPlaceholder')}
        className="h-9 w-full min-w-0 rounded-md border border-border bg-surface pl-7 pr-2
          text-xs text-text placeholder:text-muted focus:border-brand focus:outline-none" />
    </div>
    <p role="status" aria-live="polite" className="my-3 text-[10px] text-muted">
      {t('docs.searchResults', { count: visible.length })}
    </p>
    {visible.length === 0 ? <div className="space-y-3 py-3 text-xs text-muted">
      <p>{t('docs.noResults')}</p>
      <button type="button" onClick={() => onQueryChange('')} className="text-brand">
        {t('docs.clearSearch')}
      </button>
    </div> : null}
    <ul className="space-y-1">
      {visible.map((section, index) => <li key={section.id}>
        {index === 0 || visible[index - 1]?.groupKey !== section.groupKey
          ? <p className="label-caps pb-2 pt-5 text-[9px]">{t(section.groupKey)}</p> : null}
        <a href={`#${section.id}`}
          aria-current={activeSectionId === section.id ? 'location' : undefined}
          onClick={(event) => { event.preventDefault(); onNavigate(section.id); }}
          className={cn('block min-h-10 rounded-md border-l-2 px-2 py-3 text-xs leading-4',
            'focus-visible:outline focus-visible:outline-brand',
            activeSectionId === section.id ? 'border-brand bg-brand/5 font-medium text-text'
              : 'border-transparent text-muted hover:bg-surface-2 hover:text-text')}>
          {t(section.titleKey)}
        </a>
      </li>)}
    </ul>
  </nav>;
}
