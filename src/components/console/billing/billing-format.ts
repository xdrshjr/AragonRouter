import { formatNumber } from '@/components/console/format';
import type { LocalizedText, PlanCard } from '@/components/console/api';
import type { Locale } from '@/i18n/types';

/**
 * Presentation helpers for money, dates and bilingual catalog text.
 *
 * Money is an integer number of cents end to end; it only becomes text here, by integer
 * arithmetic, so `0.1 + 0.2` style float artifacts cannot reach a price. Like `format.ts`,
 * nothing here calls `Intl` defaults or `toLocaleString`: the output is the same on every
 * machine and on the server and the browser.
 */

const CURRENCY_SYMBOL = '¥';

/** `10` -> `¥0.10`, `123450` -> `¥1,234.50`; a nonsense value renders as `¥0.00`. */
export function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.trunc(cents)) : 0;
  const yuan = Math.trunc(safe / 100);
  const fen = String(safe % 100).padStart(2, '0');
  return `${CURRENCY_SYMBOL}${formatNumber(yuan)}.${fen}`;
}

/** `10` -> `0.10`: the text an input shows for a price in yuan (no symbol, no separators). */
export function centsToYuanText(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.trunc(cents)) : 0;
  return `${Math.trunc(safe / 100)}.${String(safe % 100).padStart(2, '0')}`;
}

const YUAN_PATTERN = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/**
 * Parse what an operator typed as a price in yuan into integer cents.
 *
 * Strict on purpose: at most two decimals, digits only, no sign, no exponent. `"0.1"` and
 * `"0.10"` are both 10 cents; `"0.101"`, `"1e2"`, `"-1"` and the empty string are `null`,
 * because silently rounding a price is how a plan ends up costing the wrong amount.
 */
export function parseYuanToCents(input: string): number | null {
  const match = YUAN_PATTERN.exec(input.trim());
  if (match === null) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  return whole * 100 + fraction;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** `1795000000000` -> `2026-11-17` in the viewer's time zone; `null` -> `—`. */
export function formatEpochDate(epochMs: number | null | undefined): string {
  if (epochMs === null || epochMs === undefined || !Number.isFinite(epochMs)) return '—';
  const date = new Date(epochMs);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `2026-11-17 08:30` in the viewer's time zone; `null` -> `—`. */
export function formatEpochDateTime(epochMs: number | null | undefined): string {
  if (epochMs === null || epochMs === undefined || !Number.isFinite(epochMs)) return '—';
  const date = new Date(epochMs);
  return `${formatEpochDate(epochMs)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The `YYYY-MM-DD` text of a `<input type="date">` for an instant, or `''`. */
export function epochToDateInput(epochMs: number | null | undefined): string {
  return epochMs === null || epochMs === undefined ? '' : formatEpochDate(epochMs);
}

/**
 * The instant a `<input type="date">` value means: the end of that local day, so a
 * subscription "until 2026-12-22" is still usable throughout the 22nd.
 */
export function dateInputToEpoch(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 0);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

/** Whole numbers with thousands separators: `7420` -> `7,420`. */
export function formatCount(value: number): string {
  return formatNumber(value);
}

function trimFraction(value: number): string {
  const fixed = value >= 100 ? value.toFixed(0) : value.toFixed(2);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

/** `1214455` -> `1.21M`; small counts stay exact (`7420` -> `7,420`). */
export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const absolute = Math.abs(value);
  if (absolute < 1_000_000) return formatNumber(value);
  if (absolute < 1_000_000_000) return `${trimFraction(value / 1_000_000)}M`;
  return `${trimFraction(value / 1_000_000_000)}B`;
}

/** The copy of a `{zh, en}` pair in the active language, falling back to the other one. */
export function pickLocalized(text: LocalizedText, locale: Locale): string {
  const preferred = locale === 'zh-CN' ? text.zh : text.en;
  return preferred.length > 0 ? preferred : text.zh || text.en;
}

/** The server-built feature bullets of a plan in the active language. */
export function pickFeatures(plan: PlanCard, locale: Locale): string[] {
  const preferred = locale === 'zh-CN' ? plan.features.zh : plan.features.en;
  return preferred.length > 0 ? preferred : plan.features.en;
}

/** Days from `now` to `epochMs`, rounded up, never below zero. */
export function daysUntil(epochMs: number, now: number): number {
  if (!Number.isFinite(epochMs) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.ceil((epochMs - now) / 86_400_000));
}

/** `mm:ss` of a remaining duration in milliseconds, for the payment countdown. */
export function formatCountdown(remainingMs: number): string {
  const safeMs = Number.isFinite(remainingMs) ? remainingMs : 0;
  const totalSeconds = Math.max(0, Math.ceil(safeMs / 1000));
  return `${pad(Math.trunc(totalSeconds / 60))}:${pad(totalSeconds % 60)}`;
}

/** `200` -> `×2`, `50` -> `×0.5`: a quota multiplier in percent as people say it. */
export function formatMultiplier(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return '×1';
  const value = percent / 100;
  const text = Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '');
  return `×${text.endsWith('.') ? text.slice(0, -1) : text}`;
}

/** The URL when it is a plain `http(s)` address, otherwise `null` (never a `javascript:` link). */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}
