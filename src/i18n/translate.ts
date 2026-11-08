/**
 * Interpolation, the fallback chain and the translator factory.
 *
 * Everything here is a pure function of its arguments: no `Intl`, no `Date`, no global
 * state. That is what lets the server render and a test render produce the same bytes,
 * and it is also why a panel can be rendered in `environment: 'node'` with no Provider.
 */

import { MESSAGES } from '@/i18n/messages';
import type {
  Locale,
  MessageKey,
  MessageParams,
  PluralBaseOf,
  PluralTranslate,
  Translate,
  Translator,
} from '@/i18n/types';
import { DEFAULT_LOCALE } from '@/i18n/types';

/** `{name}` with an ASCII identifier inside; the only template syntax we support. */
const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

/**
 * Replace `{name}` with `params.name`.
 *
 * An unknown placeholder is left in place (visible in the UI, catchable in a test) rather
 * than replaced with an empty string: a silent blank is the failure mode we would never
 * notice. One `replace` pass, no backtracking risk, no nesting, no escaping - these
 * templates are ours, they never carry user HTML.
 */
export function formatMessage(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(PLACEHOLDER, (match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * The copy for one key: `locale` -> English -> the key itself.
 *
 * It never returns `undefined` and never throws. A missing key is a compile error, so the
 * fallback only exists for the transition window the design describes (a key added to
 * English and shipped before its translation): showing the English sentence beats a blank.
 */
export function getMessage(locale: Locale, key: MessageKey): string {
  const localized = MESSAGES[locale]?.[key];
  if (typeof localized === 'string' && localized.length > 0) return localized;
  const fallback = MESSAGES[DEFAULT_LOCALE]?.[key];
  if (typeof fallback === 'string' && fallback.length > 0) return fallback;
  return key;
}

/**
 * Which plural variant a count selects.
 *
 * English has `one` (exactly 1) and `other`. Chinese has no plural inflection at all, so
 * every count selects `other` - the dictionary supplies a single form for both.
 */
export function pluralSuffix(locale: Locale, count: number): 'one' | 'other' {
  if (locale !== 'en') return 'other';
  return Math.abs(count) === 1 ? 'one' : 'other';
}

/**
 * Build a translator for one language.
 *
 * Pure: calling it twice with the same locale yields two functions that return the same
 * strings, which is what makes it safe to hold in React state and in a module constant.
 */
export function createTranslator(locale: Locale): Translator {
  const t: Translate = (key, params) => formatMessage(getMessage(locale, key), params);

  const plural: PluralTranslate = (base, count, params) => {
    const suffix = pluralSuffix(locale, count);
    const withCount: MessageParams = { ...params, count };
    const variant = `${base}.${suffix}` as MessageKey;
    const template = MESSAGES[locale]?.[variant] ?? MESSAGES[DEFAULT_LOCALE]?.[variant];
    if (typeof template === 'string' && template.length > 0) {
      return formatMessage(template, withCount);
    }
    // No plural variants for this base: fall back to the base key itself.
    return formatMessage(getMessage(locale, base as MessageKey), withCount);
  };

  return { locale, t, plural };
}

/** Re-exported for callers that only need the type parameter shape. */
export type { PluralBaseOf };
