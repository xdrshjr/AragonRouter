import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';

export type ProgressTone = 'neutral' | 'brand' | 'warning' | 'danger';

const FILLS: Record<ProgressTone, string> = {
  neutral: 'bg-muted',
  brand: 'bg-brand',
  warning: 'bg-warning',
  danger: 'bg-danger',
};

export interface ProgressProps {
  value: number;
  max?: number;
  /** Accessible name; the bar carries no text of its own. */
  label: string;
  /** Spoken value (`12 of 40 keys`); defaults to the bare number. */
  valueText?: string;
  tone?: ProgressTone;
  className?: string;
}

/** Share of `value` in `max`, clamped to 0..100 and safe for a zero or invalid max. */
export function progressPercent(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

/**
 * Determinate progress bar (`role="progressbar"`).
 *
 * Only the fill width animates, and the global reduced-motion rule flattens it. The
 * numbers belong in the surrounding copy; this element exists for the shape and for
 * assistive technology (`aria-valuenow` / `aria-valuetext`).
 */
export function Progress({
  value,
  max = 100,
  label,
  valueText,
  tone = 'brand',
  className,
}: ProgressProps): ReactNode {
  const percent = progressPercent(value, max);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(Math.max(value, 0), max)}
      aria-valuetext={valueText}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-2', className)}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-200 ease-console',
          FILLS[tone],
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
