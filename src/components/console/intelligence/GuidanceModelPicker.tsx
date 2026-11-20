'use client';

import { useState, type ReactNode } from 'react';
import {
  filterModelIds,
  isModelSelected,
  toggleModel,
} from '@/components/console/intelligence/guidance-view';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceModelPickerProps {
  /** Every model name the console knows (the same list the Models tab shows). */
  ids: readonly string[];
  /** The chosen models; empty means every model. */
  value: readonly string[];
  onChange: (value: string[]) => void;
}

/**
 * A searchable checklist of public models. Nothing checked means "every model", which the
 * hint says out loud; a model that is no longer in the catalog stays listed while selected so
 * it can still be unchecked.
 */
export function GuidanceModelPicker({ ids, value, onChange }: GuidanceModelPickerProps): ReactNode {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const shown = filterModelIds(ids, value, query);
  return (
    <div className="space-y-2" data-model-picker="true">
      <Input
        type="search"
        value={query}
        placeholder={t('intelligence.guidance.modelsSearch')}
        aria-label={t('intelligence.guidance.modelsSearch')}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <ul className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-border bg-surface-2 p-2">
        {shown.length === 0 ? (
          <li className="px-1 py-2 text-xs text-muted">{t('intelligence.guidance.modelsNone')}</li>
        ) : (
          shown.map((id) => (
            <li key={id} className="flex items-center gap-2 px-1 py-0.5">
              <Checkbox
                label={id}
                checked={isModelSelected(value, id)}
                onCheckedChange={() => {
                  onChange(toggleModel(value, id));
                }}
              />
              <span className="mono min-w-0 truncate text-xs text-text">{id}</span>
            </li>
          ))
        )}
      </ul>
      {value.length > 0 ? (
        <p className="text-[11px] text-muted">{t('intelligence.guidance.modelsSelected', { count: value.length })}</p>
      ) : null}
    </div>
  );
}
