/**
 * The shared vocabulary of the console's two languages.
 *
 * `MessageKey` is derived from the English dictionary (`src/i18n/messages/en`), so a
 * misspelled or foreign key is a compile error rather than a runtime fallback: `t()`
 * takes `MessageKey`, and the Chinese dictionary is typed `Record<MessageKey, string>`,
 * which makes a missing translation a compile error too.
 *
 * This module holds only types and constants with no imports of their own, so both the
 * client bundle and the server render can use it without pulling a dictionary in.
 */

import type { en } from '@/i18n/messages/en';

/** The languages the console ships. Adding one is a four-step change; see README §15. */
export type Locale = 'en' | 'zh-CN';

/** Ordered for the (future) picker; the toggle itself only ever swaps two. */
export const LOCALES: readonly Locale[] = ['en', 'zh-CN'];

/** Used when neither the cookie nor `Accept-Language` names a language we ship. */
export const DEFAULT_LOCALE: Locale = 'en';

/**
 * Device-scoped preference cookie. Not `HttpOnly` on purpose: the toggle writes it from
 * the browser and the server reads it to render the first frame in the right language.
 * It carries no secret, so there is nothing to protect.
 */
export const LOCALE_COOKIE = 'aragon_locale';

/** One year, in seconds (`Max-Age`). */
export const LOCALE_COOKIE_MAX_AGE_S = 31_536_000;

/** Interpolation values: `{count}` in a template is replaced by `params.count`. */
export type MessageParams = Record<string, string | number>;

/** Every key the dictionaries define, i.e. the flat dotted keys of the English tree. */
export type MessageKey = keyof typeof en;

/** Translate one key; unknown placeholders are left untouched (see `formatMessage`). */
export type Translate = (key: MessageKey, params?: MessageParams) => string;

/**
 * `base` must be a key prefix that actually defines `.one` / `.other` variants.
 *
 * This *must* stay generic (`<T extends MessageKey = MessageKey>`): a conditional type
 * only distributes over a naked type parameter, so writing
 * `type PluralBase = MessageKey extends `${infer B}.one` ? B : never` matches the whole
 * union in one go, almost every member fails the template, and the result collapses to
 * `never` - which makes every `plural(...)` call a compile error. `i18n-runtime.test.ts`
 * keeps a probe for that regression.
 */
export type PluralBaseOf<T extends MessageKey = MessageKey> = T extends `${infer B}.one`
  ? B
  : never;

/** Plural-aware translate: the base key plus the count that decides the variant. */
export type PluralTranslate = (
  base: PluralBaseOf,
  count: number,
  params?: MessageParams,
) => string;

/** What every consumer of the runtime gets: where we are, and how to say something. */
export interface Translator {
  readonly locale: Locale;
  readonly t: Translate;
  readonly plural: PluralTranslate;
}

/** Context value: a translator plus the only supported way to change the language. */
export interface LocaleContextValue extends Translator {
  /** Switch language: state, cookie, `<html lang>` and the cross-tab signal. No reload. */
  readonly setLocale: (next: Locale) => void;
}

/** Input of `resolveLocale`: the two request-scoped facts, plus nothing else. */
export interface ResolveLocaleInput {
  cookieValue?: string | null;
  acceptLanguage?: string | null;
}

/**
 * The slice of `HTMLElement` that `applyLocaleToDocument` touches.
 *
 * Declared structurally so the decision layer stays testable in `environment: 'node'`
 * without a DOM and without casting a fake element to `HTMLElement`.
 */
export interface LocaleTarget {
  lang?: string;
  /** `data-locale`: a hook that does not depend on the case of `lang` (optional). */
  dataset?: { locale?: string };
}
