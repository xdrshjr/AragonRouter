import type { ProgressTone } from '@/components/ui/Progress';

/**
 * What one usage meter says, decided without producing any words (spec 3.3).
 *
 * Below 80% the bar is neutral, from 80% it warns, at 100% it is danger. A limit of `0`
 * means "no limit": there is no percentage to show, so the meter is `unlimited` and the view
 * draws a dashed, uncoloured track instead of an empty bar that would read as "0% used".
 */
export type UsageLevel = 'ok' | 'warning' | 'exhausted' | 'unlimited';

export interface UsageView {
  level: UsageLevel;
  used: number;
  /** `null` when unlimited. */
  limit: number | null;
  /** 0..100, whole number; `0` when unlimited. */
  percent: number;
  /** What is left, never negative; `null` when unlimited. */
  remaining: number | null;
  tone: ProgressTone;
}

/** The share of the limit, in percent, from which a meter starts warning. */
export const USAGE_WARNING_PERCENT = 80;

const LEVEL_TONES: Readonly<Record<UsageLevel, ProgressTone>> = {
  ok: 'neutral',
  warning: 'warning',
  exhausted: 'danger',
  unlimited: 'neutral',
};

function levelOf(used: number, limit: number): UsageLevel {
  if (used >= limit) return 'exhausted';
  // Compare products, not rounded percentages: 79.9% must not warn, 80.0% must.
  return used * 100 >= limit * USAGE_WARNING_PERCENT ? 'warning' : 'ok';
}

/**
 * Classify `used` against `limit`.
 *
 * Non-finite or negative inputs are treated as zero, and a `limit` of `0` (or less) is the
 * unlimited marker, exactly as the plan fields define it.
 */
export function describeUsage(used: number, limit: number): UsageView {
  const safeUsed = Number.isFinite(used) ? Math.max(0, used) : 0;
  const safeLimit = Number.isFinite(limit) ? Math.max(0, limit) : 0;
  if (safeLimit === 0) {
    return {
      level: 'unlimited',
      used: safeUsed,
      limit: null,
      percent: 0,
      remaining: null,
      tone: LEVEL_TONES.unlimited,
    };
  }
  const level = levelOf(safeUsed, safeLimit);
  return {
    level,
    used: safeUsed,
    limit: safeLimit,
    percent: Math.min(100, Math.floor((safeUsed / safeLimit) * 100)),
    remaining: Math.max(0, safeLimit - safeUsed),
    tone: LEVEL_TONES[level],
  };
}
