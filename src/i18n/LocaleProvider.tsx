'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  LOCALE_SIGNAL_KEY,
  applyLocaleToDocument,
  broadcastLocale,
  readLocaleFromCookieHeader,
  serializeLocaleCookie,
} from '@/i18n/locale';
import { createTranslator } from '@/i18n/translate';
import { DEFAULT_LOCALE, type Locale, type LocaleContextValue } from '@/i18n/types';

/**
 * What a component sees when nobody wrapped it in a provider.
 *
 * A *valid* English translator, not `null`: the whole UI test suite renders panels with
 * `renderToStaticMarkup` and no provider (`environment: 'node'`, no jsdom), and those
 * renders must keep working - and keep asserting English - without adding boilerplate to
 * 150 call sites. `setLocale` is a no-op there because there is no state to change.
 */
const DETACHED_VALUE: LocaleContextValue = {
  ...createTranslator(DEFAULT_LOCALE),
  setLocale: () => {
    /* no provider: nothing to switch */
  },
};

const LocaleContext = createContext<LocaleContextValue | null>(null);

export interface LocaleProviderProps {
  children: ReactNode;
  /**
   * The language the server already rendered the HTML in.
   *
   * Defaults to English so a provider can be mounted in isolation, but it must always be
   * passed from the server in the real app - see the hydration rules below.
   */
  initialLocale?: Locale;
}

/**
 * Language provider for the whole document.
 *
 * Hydration safety (the three rules the design calls out, and the reason this file is
 * reviewed carefully):
 *
 *  1. The initial value comes from props only. It is *never* read from
 *     `document.cookie` or `navigator.language` inside `useState`, because that would make
 *     the client's first render differ from the server's HTML and React would throw the
 *     subtree away.
 *  2. Nothing here formats numbers or dates, and no component may call `Date.now()` while
 *     rendering: relative times receive their `now` from the caller (`use-now.ts`).
 *  3. Switching the language is synchronous: state, cookie, `<html lang>` and the
 *     cross-tab signal change together, so the very next render is fully translated. No
 *     reload, no async chunk, therefore no third state to design for.
 *
 * The cookie stays the single source of truth; the localStorage entry written by
 * `broadcastLocale` is only a signal, so other tabs re-read the cookie instead of trusting
 * a second copy of the language.
 */
export function LocaleProvider({
  children,
  initialLocale = DEFAULT_LOCALE,
}: LocaleProviderProps): ReactNode {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof document !== 'undefined') {
      const secure = typeof window !== 'undefined' && window.location.protocol === 'https:';
      document.cookie = serializeLocaleCookie(next, { secure });
      applyLocaleToDocument(document.documentElement, next);
    }
    if (typeof window !== 'undefined') {
      broadcastLocale(window.localStorage, Date.now());
    }
  }, []);

  // Another tab switched the language: follow the cookie, never the signal's payload.
  useEffect(() => {
    function onStorage(event: StorageEvent): void {
      if (event.key !== null && event.key !== LOCALE_SIGNAL_KEY) return;
      const fromCookie = readLocaleFromCookieHeader(document.cookie);
      if (fromCookie === null) return;
      setLocaleState(fromCookie);
      applyLocaleToDocument(document.documentElement, fromCookie);
    }
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const value = useMemo<LocaleContextValue>(
    () => ({ ...createTranslator(locale), setLocale }),
    [locale, setLocale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

/**
 * The translator every component uses.
 *
 * Outside a provider it returns the English translator described above, so a component can
 * be unit-rendered on its own without a wrapper.
 */
export function useI18n(): LocaleContextValue {
  return useContext(LocaleContext) ?? DETACHED_VALUE;
}

/** The same value, but `null` when there is no provider (for code that must know). */
export function useOptionalI18n(): LocaleContextValue | null {
  return useContext(LocaleContext);
}
