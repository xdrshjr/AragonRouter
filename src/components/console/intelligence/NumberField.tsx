'use client';

import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Field, Input } from '@/components/ui/Input';
import {
  clampNumber,
  isOutOfBounds,
  type Bounds,
} from '@/components/console/intelligence/intelligence-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface NumberFieldProps {
  label: string;
  value: number;
  bounds: Bounds;
  /** Called with the clamped number, on blur or Enter. */
  onChange: (value: number) => void;
  /** Replaces the default `Range a to b` hint (for example `0 means unlimited`). */
  hint?: ReactNode;
  disabled?: boolean;
  /** Allow an empty box (it commits `null`), used by optional overrides. */
  onClear?: () => void;
  placeholder?: string;
}

/**
 * A whole-number box that clamps to the server's bounds when it loses focus.
 *
 * The draft is text so a half-typed value is never rewritten under the cursor; what leaves the
 * component is always an in-range integer, and an out-of-range entry is flagged until it is
 * committed, so the operator sees the clamp before the server applies it.
 */
export function NumberField({
  label,
  value,
  bounds,
  onChange,
  hint,
  disabled = false,
  onClear,
  placeholder,
}: NumberFieldProps): ReactNode {
  const { t } = useI18n();
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(): void {
    if (draft.trim() === '' && onClear) {
      onClear();
      return;
    }
    const next = clampNumber(draft, bounds, value);
    setDraft(String(next));
    if (next !== value) onChange(next);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') commit();
  }

  const outside = draft.trim() !== '' && isOutOfBounds(draft, bounds);
  const rangeHint = t('intelligence.advanced.rangeHint', { min: bounds.min, max: bounds.max });

  return (
    <Field label={label} hint={hint ?? rangeHint} error={outside ? rangeHint : null}>
      <Input
        type="number"
        inputMode="numeric"
        min={bounds.min}
        max={bounds.max}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        invalid={outside}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        className="tabular"
      />
    </Field>
  );
}
