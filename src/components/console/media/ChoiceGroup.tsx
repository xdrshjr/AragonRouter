'use client';

import { useId, type ReactNode } from 'react';
import { cn } from '@/components/ui/cn';

export interface ChoiceOption<T extends string> {
  value: T;
  /** What the card shows; a plain label by default. */
  content: ReactNode;
  /** Muted line under the content. */
  description?: string;
  disabled?: boolean;
  /** Why the option is disabled - shown on the card, so a greyed option explains itself. */
  reason?: string | null;
}

export interface ChoiceGroupProps<T extends string> {
  label: string;
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (value: T) => void;
  /** Grid columns class for the cards, e.g. `grid-cols-2 sm:grid-cols-3`. */
  columnsClass?: string;
  disabled?: boolean;
  /** Pill-shaped single-line options instead of cards. */
  compact?: boolean;
}

/**
 * A single choice shown as cards (or pills): real radio inputs, so arrow keys move the choice,
 * a screen reader announces "1 of 3", and a disabled option stays focusable-by-reading with
 * its reason printed on the card instead of being hidden.
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  columnsClass = 'grid-cols-1 sm:grid-cols-2',
  disabled = false,
  compact = false,
}: ChoiceGroupProps<T>): ReactNode {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 border-0 p-0">
      <legend className="mb-1.5 block p-0 text-xs font-medium text-text">{label}</legend>
      <div className={cn('grid gap-1.5', columnsClass)}>
        {options.map((option) => {
          const isSelected = option.value === value;
          const reasonId = `${name}-${option.value}-reason`;
          return (
            <label
              key={option.value}
              className={cn(
                'relative flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-md border text-left',
                'transition-colors duration-150 ease-console',
                'focus-within:outline focus-within:outline-2 focus-within:outline-offset-1',
                'focus-within:outline-brand',
                compact ? 'items-center px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm',
                isSelected
                  ? 'border-brand bg-[color:var(--brand-soft)] text-text'
                  : 'border-border-strong bg-surface-2 text-text hover:border-text-muted',
                option.disabled && 'cursor-not-allowed opacity-55 hover:border-border-strong',
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={isSelected}
                disabled={option.disabled}
                aria-describedby={option.reason ? reasonId : undefined}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              <span className="min-w-0 font-medium">{option.content}</span>
              {option.description ? (
                <span className="text-[11px] leading-4 text-muted">{option.description}</span>
              ) : null}
              {option.reason ? (
                <span id={reasonId} className="text-[11px] leading-4 text-warning">
                  {option.reason}
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
