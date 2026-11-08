/**
 * Server-side locale resolution.
 *
 * Only a Server Component (or a route handler) may import this module: it touches
 * `next/headers`. The client must use `LocaleProvider` instead.
 *
 * There is deliberately **no** `import 'server-only'` here: that package is not a
 * dependency of this project, so importing it would fail the build and violate the
 * "zero new dependencies" constraint. The boundary is enforced by this docstring, by the
 * barrel (`src/i18n/index.ts`) not re-exporting this file, and by review.
 *
 * Failures fall back to `DEFAULT_LOCALE` instead of throwing: `cookies()` and `headers()`
 * throw when called during a static render, and a console that cannot read the request
 * should render in English rather than crash.
 */

import { cookies, headers } from 'next/headers';
import { resolveLocale } from '@/i18n/locale';
import { createTranslator } from '@/i18n/translate';
import { DEFAULT_LOCALE, LOCALE_COOKIE, type Locale, type Translator } from '@/i18n/types';

/** The request's language: cookie first, then `Accept-Language`, then English. */
export async function resolveRequestLocale(): Promise<Locale> {
  try {
    const cookieStore = await cookies();
    const headerStore = await headers();
    return resolveLocale({
      cookieValue: cookieStore.get(LOCALE_COOKIE)?.value ?? null,
      acceptLanguage: headerStore.get('accept-language'),
    });
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** A translator for the current request (used by the two server-rendered pages). */
export async function getServerTranslator(): Promise<Translator> {
  return createTranslator(await resolveRequestLocale());
}
