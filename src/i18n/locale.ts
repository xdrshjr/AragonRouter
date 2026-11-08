/**
 * Locale decisions, kept free of React and of `window`.
 *
 * The language has to be known *before* the first byte of HTML leaves the server: unlike
 * the theme (a `class` a `<head>` script can swap before paint) the copy is text nodes
 * that are already in the document, so a client-only switch could only ever produce
 * "English first, Chinese a moment later". That is precisely the flash the design rules
 * out, which is why the truth lives in a cookie the server can read, and why this module
 * is deliberately pure: the server, the client and the tests all run the same decisions.
 *
 * Priority: cookie > `Accept-Language` > default. The cookie wins because a manual switch
 * must survive a reload; `Accept-Language` alone would silently undo it.
 */

import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE_S,
  LOCALES,
  type Locale,
  type LocaleTarget,
  type ResolveLocaleInput,
} from '@/i18n/types';

/** localStorage key used only to wake the other tabs; it never carries the language. */
export const LOCALE_SIGNAL_KEY = 'aragon-locale-signal';

/**
 * Fold anything into one of the shipped locales.
 *
 * `zh`, `zh-CN`, `zh-Hans`, `zh-TW` and `zh-HK` all resolve to `zh-CN`: the console ships
 * one Chinese word list, Simplified is readable for a Traditional reader, and inventing a
 * second list is a separate piece of work (README §15). Everything else is `null`.
 */
export function normalizeLocale(raw: unknown): Locale | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (value.length === 0) return null;
  const primary = value.split(/[-_]/)[0] ?? '';
  if (primary === 'zh') return 'zh-CN';
  if (primary === 'en') return 'en';
  return null;
}

/** One parsed `Accept-Language` entry: the tag, its weight, and its original position. */
interface LanguageRange {
  tag: string;
  weight: number;
  order: number;
}

/**
 * Parse one `q` parameter. Missing or malformed weights count as `1` (a lenient reading:
 * a broken header should not hide a language the browser clearly asked for), while an
 * explicit `q=0` is the one value that *excludes* a range, as RFC 9110 defines it.
 */
function parseWeight(params: string): number {
  for (const param of params.split(';')) {
    const trimmed = param.trim();
    if (!trimmed.toLowerCase().startsWith('q=')) continue;
    const weight = Number(trimmed.slice(2));
    if (!Number.isFinite(weight)) return 1;
    if (weight < 0 || weight > 1) return 1;
    return weight;
  }
  return 1;
}

/** Split a header into weighted ranges, dropping those the client excluded. */
function parseRanges(header: string): LanguageRange[] {
  const ranges: LanguageRange[] = [];
  const parts = header.split(',');
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? '';
    const [rawTag = '', ...params] = part.split(';');
    const tag = rawTag.trim();
    if (tag.length === 0) continue;
    const weight = parseWeight(params.join(';'));
    if (weight <= 0) continue;
    ranges.push({ tag, weight, order: index });
  }
  return ranges;
}

/**
 * Best shipped locale for an `Accept-Language` header, or `null`.
 *
 * Sorting is explicit (weight descending, original order ascending) instead of relying on
 * `Array.prototype.sort` stability, and only the primary subtag is consulted, so
 * `zh-CN,zh;q=0.9,en;q=0.8` resolves on the first range without any weight arithmetic.
 */
export function parseAcceptLanguage(header: string | null | undefined): Locale | null {
  if (typeof header !== 'string' || header.trim().length === 0) return null;
  const ranges = parseRanges(header).sort((left, right) => {
    if (right.weight !== left.weight) return right.weight - left.weight;
    return left.order - right.order;
  });
  for (const range of ranges) {
    const locale = normalizeLocale(range.tag);
    if (locale !== null) return locale;
  }
  return null;
}

/** Cookie first, then the header, then the default. */
export function resolveLocale(input: ResolveLocaleInput): Locale {
  return (
    normalizeLocale(input.cookieValue) ??
    parseAcceptLanguage(input.acceptLanguage) ??
    DEFAULT_LOCALE
  );
}

/** The only other language: the toggle is a two-state switch, not a picker. */
export function nextLocale(locale: Locale): Locale {
  return locale === 'en' ? 'zh-CN' : 'en';
}

/**
 * `Set-Cookie` value for the listener.
 *
 * `SameSite=Lax` and `Path=/` so the value is sent on the next navigation; `Secure` only
 * on HTTPS (a plain-HTTP LAN deployment would otherwise drop the cookie and the switch
 * would look broken). No `HttpOnly`: the toggle writes it client-side.
 */
export function serializeLocaleCookie(locale: Locale, options: { secure?: boolean } = {}): string {
  const parts = [
    `${LOCALE_COOKIE}=${locale}`,
    'Path=/',
    `Max-Age=${LOCALE_COOKIE_MAX_AGE_S}`,
    'SameSite=Lax',
  ];
  if (options.secure === true) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Minimal `document.cookie` reader.
 *
 * Hand-rolled rather than a dependency: the format is `; `-separated `name=value` pairs.
 * `decodeURIComponent` failures skip the pair, and the value still has to survive
 * `normalizeLocale`, so a poisoned cookie falls back to the default instead of throwing.
 */
export function readLocaleFromCookieHeader(
  cookieHeader: string | null | undefined,
): Locale | null {
  if (typeof cookieHeader !== 'string' || cookieHeader.length === 0) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0) continue;
    if (pair.slice(0, separator).trim() !== LOCALE_COOKIE) continue;
    let value = pair.slice(separator + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      continue;
    }
    const locale = normalizeLocale(value);
    if (locale !== null) return locale;
  }
  return null;
}

/** Is this one of the languages we ship? (Used by the cross-tab listener.) */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * Point the document at `locale`.
 *
 * `lang` drives font fallback, hyphenation, screen-reader pronunciation and the CJK
 * typography rules in `globals.css`; `data-locale` is a stable hook for CSS that must not
 * depend on the case of the attribute value.
 */
export function applyLocaleToDocument(
  target: LocaleTarget | null | undefined,
  locale: Locale,
): void {
  if (!target) return;
  target.lang = locale;
  if (target.dataset) target.dataset.locale = locale;
}

/**
 * Wake the other tabs.
 *
 * The stored value is a timestamp, never the language: the cookie stays the single source
 * of truth, and a signal that carried the language could disagree with it.
 */
export function broadcastLocale(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  at: number,
): void {
  if (!storage) return;
  try {
    storage.setItem(LOCALE_SIGNAL_KEY, String(at));
  } catch {
    // Private mode / quota: the other tabs simply keep the old language until reload.
  }
}
