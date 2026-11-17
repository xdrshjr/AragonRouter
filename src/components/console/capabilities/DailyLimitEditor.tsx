'use client';

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Input } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import { parseDailyLimit } from '@/components/console/capabilities/capability-state';
import { useI18n } from '@/i18n/LocaleProvider';

export interface DailyLimitEditorProps {
  /** The stored limit; `0` means unlimited. */
  value: number;
  /** What one unit is ("images", "k chars"), shown beside the box. */
  unitLabel: string;
  /** Accessible name of the box (names the capability or the scope). */
  label: string;
  disabled?: boolean;
  /** Persist a limit; resolves false when the write failed (the box then reverts). */
  onSave: (value: number) => Promise<boolean>;
}

/** The text in the box, whether it is refused, and the save that Enter or leaving triggers. */
function useLimitDraft(value: number, onSave: (value: number) => Promise<boolean>) {
  const [draft, setDraft] = useState(String(value));
  const [hasProblem, setHasProblem] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // A refetched row is the authority: show its value again whenever it changes.
  useEffect(() => {
    setDraft(String(value));
    setHasProblem(false);
  }, [value]);

  async function commit(): Promise<void> {
    const parsed = parseDailyLimit(draft);
    setHasProblem(parsed === null);
    if (parsed === null || parsed === value) return;
    setIsSaving(true);
    const isSaved = await onSave(parsed);
    setIsSaving(false);
    if (!isSaved) setDraft(String(value));
  }

  function revert(): void {
    setDraft(String(value));
    setHasProblem(false);
  }

  return { draft, setDraft, hasProblem, isSaving, commit, revert };
}

/**
 * An inline daily-limit box: Enter or leaving the box saves, Escape reverts, a value that is
 * not a whole number is refused next to the box. The hint under it is the contract every
 * quota in this console shares: `0` is unlimited and the counters reset at UTC midnight.
 */
export function DailyLimitEditor({
  value,
  unitLabel,
  label,
  disabled = false,
  onSave,
}: DailyLimitEditorProps): ReactNode {
  const { t } = useI18n();
  const hintId = useId();
  const limit = useLimitDraft(value, onSave);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void limit.commit();
    } else if (event.key === 'Escape') {
      limit.revert();
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <Input
          value={limit.draft}
          inputMode="numeric"
          mono
          block={false}
          aria-label={label}
          aria-describedby={hintId}
          invalid={limit.hasProblem}
          disabled={disabled || limit.isSaving}
          className="h-8 w-20 text-right"
          onChange={(event) => {
            limit.setDraft(event.target.value);
          }}
          onBlur={() => {
            void limit.commit();
          }}
          onKeyDown={handleKeyDown}
        />
        <span className="text-xs text-muted">{unitLabel}</span>
        {limit.isSaving ? <Spinner size={12} label={t('common.state.working')} /> : null}
      </div>
      <p
        id={hintId}
        className={limit.hasProblem ? 'text-[11px] leading-4 text-danger' : 'sr-only'}
      >
        {limit.hasProblem ? t('capability.limit.invalid') : t('capability.limit.hint')}
      </p>
    </div>
  );
}
