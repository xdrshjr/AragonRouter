'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/components/ui/cn';

const BOX_CLASS = cn(
  'h-4 w-4 cursor-pointer appearance-none rounded border',
  'transition-colors duration-150 ease-console',
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  'focus-visible:outline-brand',
  'disabled:cursor-not-allowed disabled:opacity-50',
);
const BOX_FILLED = 'border-brand bg-brand';
const BOX_EMPTY = 'border-border-strong bg-surface-2 hover:border-text-muted';

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Accessible name. Required: a bare box is unusable with a screen reader. */
  label: string;
  /** Partial selection (some, not all, children chosen); wins over `checked` visually. */
  indeterminate?: boolean;
  id?: string;
  /** Ids of the elements describing this box, applied as `aria-describedby`. */
  describedBy?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Styled native checkbox.
 *
 * The control stays a real `<input type="checkbox">`, so Space toggles it, form
 * semantics and the browser's own focus handling come for free; only the paint is
 * replaced. `indeterminate` has no HTML attribute, hence the effect that sets the DOM
 * property. The box and its glyph differ (check, dash, empty) so state is never
 * carried by colour alone.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  indeterminate = false,
  id,
  describedBy,
  disabled = false,
  className,
}: CheckboxProps): ReactNode {
  const generatedId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const filled = checked || indeterminate;

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <span
      className={cn(
        'relative inline-flex h-4 w-4 shrink-0 items-center justify-center',
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id ?? generatedId}
        type="checkbox"
        checked={checked}
        aria-label={label}
        aria-describedby={describedBy}
        aria-checked={indeterminate ? 'mixed' : undefined}
        disabled={disabled}
        onChange={(event) => {
          onCheckedChange(event.target.checked);
        }}
        className={cn(BOX_CLASS, filled ? BOX_FILLED : BOX_EMPTY)}
      />
      <span
        aria-hidden="true"
        className={
          'pointer-events-none absolute inset-0 flex items-center justify-center text-on-brand'
        }
      >
        {indeterminate ? (
          <Minus size={12} strokeWidth={3} />
        ) : checked ? (
          <Check size={12} strokeWidth={3} />
        ) : null}
      </span>
    </span>
  );
}
