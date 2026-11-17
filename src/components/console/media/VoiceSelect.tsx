'use client';

import { useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Field, Input } from '@/components/ui/Input';
import { cn } from '@/components/ui/cn';
import type { VoiceView } from '@/components/console/media/studio-limits';
import { groupVoices, type VoiceGroup } from '@/components/console/media/studio-state';
import { useI18n } from '@/i18n/LocaleProvider';
import type { Translate } from '@/i18n/types';

/** The language heading of a voice group; an unknown tag is shown as "Other". */
export function voiceLanguageLabel(t: Translate, language: string): string {
  if (language === 'zh-CN') return t('media.voice.langZh');
  return language === 'en-US' ? t('media.voice.langEn') : t('media.voice.langOther');
}

/**
 * The groups to show: the search result, plus the chosen voice when the search would hide it.
 * Without that a select whose value is not among its options silently shows another voice.
 */
export function visibleVoiceGroups(
  voices: readonly VoiceView[],
  query: string,
  selectedId: string,
): VoiceGroup[] {
  const groups = groupVoices(voices, query);
  const isSelectedShown = groups.some((group) => group.voices.some((v) => v.id === selectedId));
  const selected = voices.find((voice) => voice.id === selectedId);
  if (isSelectedShown || selected === undefined) return groups;
  return [
    {
      key: 'selected',
      language: selected.language,
      category: selected.category,
      voices: [selected],
    },
    ...groups,
  ];
}

const SELECT_CLASS = cn(
  'h-9 w-full rounded-md border border-border-strong bg-surface-2 px-2.5 text-sm text-text',
  'focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25',
  'disabled:cursor-not-allowed disabled:opacity-60',
);

export interface VoiceSelectProps {
  voices: readonly VoiceView[];
  value: string;
  onChange: (voiceId: string) => void;
  disabled?: boolean;
}

/**
 * A searchable voice list grouped by language and category. The search box narrows the groups
 * as the member types; the list itself is a native select, which keeps the keyboard, the screen
 * reader and the phone's own picker working without any custom listbox.
 */
export function VoiceSelect({
  voices,
  value,
  onChange,
  disabled = false,
}: VoiceSelectProps): ReactNode {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const groups = visibleVoiceGroups(voices, query, value);
  const hasMatch = groupVoices(voices, query).length > 0;
  return (
    <div className="space-y-2">
      <Field label={t('media.voice.searchLabel')}>
        {({ id }) => (
          <Input
            id={id}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('media.voice.searchPlaceholder')}
            autoComplete="off"
            leading={<Search size={13} aria-hidden="true" />}
            disabled={disabled}
          />
        )}
      </Field>
      <Field label={t('media.voice.voiceLabel')}>
        {({ id }) => (
          <select
            id={id}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            className={SELECT_CLASS}
          >
            {groups.map((group) => (
              <optgroup
                key={group.key}
                label={`${voiceLanguageLabel(t, group.language)} · ${group.category}`}
              >
                {group.voices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      {hasMatch ? null : (
        <p role="status" className="text-xs leading-5 text-muted">
          {t('media.voice.noMatch')}
        </p>
      )}
    </div>
  );
}
