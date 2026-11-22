import type { RevenueDay } from '@/components/console/api';

/**
 * Geometry and text of the 30-day revenue chart, kept apart from the SVG so the scale, the
 * summary sentence and the screen-reader table are asserted without rendering.
 *
 * Real and simulated money are two separate series: they are never added, and a day's bar of
 * each kind is drawn side by side (solid = real, outlined = simulated).
 */

export const CHART_WIDTH = 600;
export const CHART_HEIGHT = 120;
export const CHART_TOP = 6;
export const CHART_BOTTOM = 18;

export interface TrendBar {
  day: string;
  kind: 'real' | 'mock';
  x: number;
  y: number;
  width: number;
  height: number;
  cents: number;
}

export interface TrendGeometry {
  bars: TrendBar[];
  /** The value the tallest bar stands for, in cents (never below 1). */
  maxCents: number;
  /** Indices (into the days) that carry a date tick: first, middle and last. */
  tickIndexes: number[];
}

/** Largest single-day amount of either series: one scale for both, so heights are comparable. */
export function scaleMaxCents(days: readonly RevenueDay[]): number {
  return Math.max(1, ...days.flatMap((entry) => [entry.realCents, entry.mockCents]));
}

export function buildTrendGeometry(days: readonly RevenueDay[]): TrendGeometry {
  const maxCents = scaleMaxCents(days);
  const plotHeight = CHART_HEIGHT - CHART_TOP - CHART_BOTTOM;
  const slot = days.length === 0 ? 0 : CHART_WIDTH / days.length;
  const width = Math.max(1, slot * 0.34);
  const bars: TrendBar[] = [];
  days.forEach((entry, index) => {
    const series = [
      { kind: 'real' as const, cents: entry.realCents, offset: slot * 0.14 },
      { kind: 'mock' as const, cents: entry.mockCents, offset: slot * 0.52 },
    ];
    for (const item of series) {
      if (item.cents <= 0) continue;
      const height = Math.max(2, (item.cents / maxCents) * plotHeight);
      bars.push({
        day: entry.day,
        kind: item.kind,
        x: index * slot + item.offset,
        y: CHART_HEIGHT - CHART_BOTTOM - height,
        width,
        height,
        cents: item.cents,
      });
    }
  });
  const last = Math.max(0, days.length - 1);
  return { bars, maxCents, tickIndexes: [...new Set([0, Math.floor(last / 2), last])] };
}

export interface TrendTotals {
  realCents: number;
  mockCents: number;
  orders: number;
  activeDays: number;
}

/** Sums within one series only; the two money totals are reported separately. */
export function trendTotals(days: readonly RevenueDay[]): TrendTotals {
  return days.reduce<TrendTotals>(
    (sum, entry) => ({
      realCents: sum.realCents + entry.realCents,
      mockCents: sum.mockCents + entry.mockCents,
      orders: sum.orders + entry.orders,
      activeDays: sum.activeDays + (entry.orders > 0 ? 1 : 0),
    }),
    { realCents: 0, mockCents: 0, orders: 0, activeDays: 0 },
  );
}

/** `MM-DD` of a `YYYY-MM-DD` day, for the axis ticks. */
export function shortDay(day: string): string {
  return day.slice(5);
}

export interface TrendTableRow {
  day: string;
  realCents: number;
  mockCents: number;
  orders: number;
}

/** The days that had at least one paid order: the screen-reader table skips empty ones. */
export function trendTableRows(days: readonly RevenueDay[]): TrendTableRow[] {
  return days.filter((entry) => entry.orders > 0);
}
