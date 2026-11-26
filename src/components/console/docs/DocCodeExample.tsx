'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';
import { buildDocSnippet } from '@/shared/api-docs/snippets';
import type { DocExample, SnippetLanguage } from '@/shared/api-docs/types';

const LANGUAGES: readonly SnippetLanguage[] = ['curl', 'python', 'node', 'powershell'];

function activateTab(event: KeyboardEvent, options: {
  index: number; id: string; onLanguageChange: (language: SnippetLanguage) => void;
}) {
  const offsets: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
  let next: number | undefined;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = LANGUAGES.length - 1;
  else if (event.key in offsets) {
    next = (options.index + offsets[event.key]! + LANGUAGES.length) % LANGUAGES.length;
  }
  if (next === undefined) return;
  event.preventDefault();
  const choice = LANGUAGES[next]!;
  options.onLanguageChange(choice);
  document.getElementById(`${options.id}-${choice}`)?.focus();
}

/** Copy raw text and keep a selectable fallback if clipboard access is unavailable. */
export function DocCopyAction({ value, label, ariaLabel, disabled = false, className = '' }: {
  value: string; label: string; ariaLabel?: string; disabled?: boolean; className?: string;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [isFailed, setIsFailed] = useState(false);
  return <div className="min-w-0">
    {disabled ? <Button size="sm" className={`min-h-10 ${className}`} disabled>{label}</Button>
      : <CopyButton value={value} label={label} ariaLabel={ariaLabel}
        className={`min-h-10 ${className}`}
        onResult={(ok) => {
          setIsFailed(!ok);
          toast.push({ title: ok ? t('docs.copied') : t('docs.copyFailed'),
            tone: ok ? 'success' : 'danger', durationMs: 1600 });
        }} />}
    {isFailed ? <div className="mt-2 space-y-1" role="status">
      <p className="text-xs text-muted">{t('docs.copyFailed')}</p>
      <textarea readOnly value={value} aria-label={t('docs.manualCopy')}
        onFocus={(event) => event.currentTarget.select()}
        className="mono w-full rounded-md border border-border bg-bg p-2 text-xs" rows={6} />
    </div> : null}
  </div>;
}

/** Local accessible tabs share the reader's language selection across all examples. */
export function DocCodeExample({ example, language, onLanguageChange, origin }: {
  example: DocExample; language: SnippetLanguage;
  onLanguageChange: (language: SnippetLanguage) => void; origin: string | null;
}) {
  const { t } = useI18n();
  const id = useId();
  const code = buildDocSnippet(example, language, origin);
  return <div className="my-5 min-w-0 overflow-hidden rounded-lg border border-border">
    <span className="sr-only">{t('docs.requestExample')}</span>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border
      bg-surface-2/60 px-3 py-2">
      <div role="tablist" aria-label={t('docs.language')} className="flex flex-wrap gap-1">
        {LANGUAGES.map((name, index) => <button key={name} type="button" role="tab"
          id={`${id}-${name}`} aria-controls={`${id}-panel`} aria-selected={name === language}
          tabIndex={name === language ? 0 : -1}
          onClick={() => onLanguageChange(name)}
          onKeyDown={(event) => activateTab(event, { index, id, onLanguageChange })}
          className={`min-h-10 rounded px-2 py-1 text-xs focus-visible:outline-brand ${
            name === language
            ? 'bg-surface font-medium text-text shadow-sm' : 'text-muted hover:text-text'}`}>
          {name}
        </button>)}
      </div>
      <DocCopyAction value={code} label={t('docs.copyCode')} />
    </div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${language}`} tabIndex={0}>
      <pre className="mono max-h-[32rem] overflow-auto bg-bg p-4 text-[12px] leading-6 text-text">
        <code>{code}</code>
      </pre>
    </div>
    {example.noteKeys.map((key) => <p key={key}
      className="border-t border-border bg-surface px-4 py-3 text-xs leading-5 text-muted">
      {t(key)}
    </p>)}
  </div>;
}
