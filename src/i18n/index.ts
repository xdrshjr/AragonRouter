/**
 * Client-safe barrel for the i18n runtime.
 *
 * `server.ts` is intentionally absent: it imports `next/headers` and must never end up in
 * a client bundle. Server code imports `@/i18n/server` directly.
 */
export type {
  Locale,
  LocaleContextValue,
  LocaleTarget,
  MessageKey,
  MessageParams,
  PluralBaseOf,
  PluralTranslate,
  ResolveLocaleInput,
  Translate,
  Translator,
} from '@/i18n/types';
export {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE_S,
} from '@/i18n/types';
export { MESSAGES, type MessageDict } from '@/i18n/messages';
export { createTranslator, formatMessage, getMessage, pluralSuffix } from '@/i18n/translate';
export {
  LOCALE_SIGNAL_KEY,
  applyLocaleToDocument,
  broadcastLocale,
  isLocale,
  nextLocale,
  normalizeLocale,
  parseAcceptLanguage,
  readLocaleFromCookieHeader,
  resolveLocale,
  serializeLocaleCookie,
} from '@/i18n/locale';
export {
  LocaleProvider,
  useI18n,
  useOptionalI18n,
  type LocaleProviderProps,
} from '@/i18n/LocaleProvider';
