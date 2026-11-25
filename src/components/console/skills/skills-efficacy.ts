/**
 * The decision layer of the efficacy surfaces (spec E §4.4): no React, no I/O, so the numbers a
 * screen shows can be unit tested without a renderer.
 *
 * Three habits are encoded here rather than in the components:
 * - a ratio over a small sample is `null`, never `0%` (a fabricated zero is a lie the page can
 *   never correct);
 * - `hints` is a delivery count, so "self-sufficiency" is an upper bound and every label says so;
 * - "needs attention" is one named predicate, so the chip and the filter cannot disagree.
 */

/** Below this many hints a window is a sample, not a trend. Same 30 as the statistics tab. */
export const MIN_SAMPLE = 30;

/** A row of `SkillStatsDto.bySkill`, as the pure helpers read it. */
export interface SkillSignalRow {
  skillId: string;
  slug: string | null;
  name: string | null;
  status: string | null;
  hints: number;
  fetched: number;
  dropped: number;
  escalated: number;
  continued: number;
  helped: number;
  misleading: number;
  flagged: boolean;
}

/**
 * Continued calls as a share of deliveries: the "the card was enough" upper bound.
 *
 * `null` instead of `0` under {@link MIN_SAMPLE}: with three hints a ratio is noise, and showing
 * `0%` would read as a verdict rather than as an absence of data (AC-E-21).
 */
export function selfSufficiencyOf(row: Pick<SkillSignalRow, 'hints' | 'continued'>): number | null {
  if (row.hints < MIN_SAMPLE) return null;
  return Math.round((row.continued / row.hints) * 100);
}

/** Escalated pulls as a share of deliveries - the "the card was not enough" upper bound. */
export function escalationRateOf(row: Pick<SkillSignalRow, 'hints' | 'escalated'>): number | null {
  if (row.hints < MIN_SAMPLE) return null;
  return Math.round((row.escalated / row.hints) * 100);
}

/**
 * True when somebody should look at this skill.
 *
 * Two independent reasons: a human already flagged it, or it was delivered often enough to judge
 * and almost always needed the full text with no single call completed on the card alone. `0.6`
 * is a language-level threshold ("sent, but nearly always pulled"), not a measured one (L-E-10).
 */
export function needsAttention(row: SkillSignalRow): boolean {
  if (row.flagged) return true;
  if (row.hints < MIN_SAMPLE) return false;
  return row.escalated / row.hints >= 0.6 && row.continued === 0;
}

/** The columns the table can be ordered by; each one is a `<button>` with `aria-sort` (§8.2). */
export const SIGNAL_SORT_KEYS = [
  'hints',
  'escalated',
  'continued',
  'selfSufficiency',
  'helped',
  'misleading',
] as const;
export type SignalSortKey = (typeof SIGNAL_SORT_KEYS)[number];
export type SortDirection = 'asc' | 'desc';

export interface SignalSort {
  key: SignalSortKey;
  direction: SortDirection;
}

/**
 * The value a column is ordered by. `selfSufficiency` is a ratio, so it is `null` under the
 * sample floor - and `null` sorts last in both directions rather than pretending to be zero.
 */
function sortValueOf(row: SkillSignalRow, key: SignalSortKey): number | null {
  if (key === 'selfSufficiency') return selfSufficiencyOf(row);
  return row[key];
}

/**
 * Order rows by one column; ties are broken by id so two renders never disagree.
 *
 * A `null` value (an unmeasurable ratio) always sinks to the bottom: ascending order would
 * otherwise lead with the rows nobody can judge yet.
 */
export function sortRows<T extends SkillSignalRow>(
  rows: readonly T[],
  sort: SignalSort = { key: 'hints', direction: 'desc' },
): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValueOf(a, sort.key);
    const right = sortValueOf(b, sort.key);
    if (left === null && right === null) return a.skillId.localeCompare(b.skillId);
    if (left === null) return 1;
    if (right === null) return -1;
    return sign * (left - right) || a.skillId.localeCompare(b.skillId);
  });
}

/** The default order of the table: most delivered first (§8.2). */
export function sortBySignal<T extends SkillSignalRow>(rows: readonly T[]): T[] {
  return sortRows(rows, { key: 'hints', direction: 'desc' });
}

/**
 * Clicking a header means: sort by it, or flip the direction when it is already the sort.
 *
 * Kept here rather than in the component so the toggle is testable without a renderer.
 */
export function nextSort(current: SignalSort, key: SignalSortKey): SignalSort {
  if (current.key !== key) return { key, direction: 'desc' };
  return { key, direction: current.direction === 'desc' ? 'asc' : 'desc' };
}

/**
 * Which of the three empty states §8.5 asks for, or `none` when there is something to show.
 *
 * Distinguishing them matters: "nothing was ever delivered", "delivered but no card entered a
 * request" and "delivered, outcomes still being computed" look identical as three zeroes and
 * mean three different things to an operator.
 */
export type EfficacyEmptyState = 'none' | 'noDeliveries' | 'awaitingOutcomes';

export function emptyStateOf(input: {
  rows: number;
  hints: number;
  escalated: number;
  continued: number;
}): EfficacyEmptyState {
  if (input.rows === 0) return 'noDeliveries';
  if (input.hints === 0) return 'noDeliveries';
  if (input.escalated === 0 && input.continued === 0) return 'awaitingOutcomes';
  return 'none';
}

export interface SignalSummary {
  hints: number;
  fetched: number;
  escalated: number;
  continued: number;
  /** `null` under {@link MIN_SAMPLE} - the page prints a dash, never `0%`. */
  selfSufficiency: number | null;
  attention: number;
}

/** The four headline numbers of the efficacy tab, from the window's own rows. */
export function summarizeSignals(rows: readonly SkillSignalRow[]): SignalSummary {
  const totals = rows.reduce(
    (sum, row) => ({
      hints: sum.hints + row.hints,
      fetched: sum.fetched + row.fetched,
      escalated: sum.escalated + row.escalated,
      continued: sum.continued + row.continued,
    }),
    { hints: 0, fetched: 0, escalated: 0, continued: 0 },
  );
  return {
    ...totals,
    selfSufficiency: selfSufficiencyOf(totals),
    attention: rows.filter(needsAttention).length,
  };
}

/** The readiness level of a row, from the list DTO; `null` when the server did not send one. */
export function readinessLevelOf(row: { readiness?: { level: string } | undefined }): string | null {
  return row.readiness?.level ?? null;
}
