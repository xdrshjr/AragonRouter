'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { normalizeLocale } from '@/i18n/locale';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE_S } from '@/i18n/types';

/**
 * The landing page's language switch, as a Server Action.
 *
 * There is deliberately no client component here. The console's `LocaleToggle` switches
 * language in the browser and re-renders from the cookie, which needs JavaScript; the
 * marketing page ships one client island in total (`CopyButton`) and a visitor without
 * JavaScript is exactly the visitor a `<form>` serves. `Next` renders an action id into the
 * form, so the no-JS POST lands on this function too - one code path, two transports.
 *
 * Only this page's footer calls it, and it always ends in a redirect, so the action never
 * has a value to return.
 */

/** Longest `next` target accepted, matching `sanitizeNextPath` in the console. */
const MAX_NEXT_LENGTH = 512;

/**
 * A local path, or `null` when the value is not one.
 *
 * A copy of the console's `sanitizeNextPath` rules rather than an import of it: that module
 * (`@/components/console/nav`) imports eighteen `lucide-react` icons, and pulling the icon
 * set into this Server Action's server graph just to reuse a dozen lines of path checking is
 * a bad trade. `//host` and `/\host` are protocol-relative URLs in browsers, so both are
 * rejected; anything with a backslash or a control character is rejected as well.
 *
 * `null` and `'/'` are deliberately different answers. The footer always sends `next=/`, so
 * a value that fails these rules cannot have come from the page - it was edited in the
 * request - and the caller has to treat it as a rejected form rather than as a missing field.
 */
function safeNextPath(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string') return '/';
  const candidate = value.trim();
  if (candidate.length === 0) return '/';
  if (candidate.length > MAX_NEXT_LENGTH) return null;
  if (!candidate.startsWith('/')) return null;
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return null;
  if (candidate.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(candidate)) return null;
  return candidate;
}

/**
 * Is this request served over HTTPS, judging by the proxy header?
 *
 * `isSecureRequest` in `@/lib/auth` takes a `Request`, and a Server Action has no `Request`
 * object - only `headers()`. The rule is kept identical to that function's (the first value
 * of `x-forwarded-proto`), which is what a reverse proxy in front of `next start` sets.
 */
async function isSecureRequest(): Promise<boolean> {
  const headerStore = await headers();
  const forwarded = headerStore.get('x-forwarded-proto');
  if (forwarded === null) return false;
  return forwarded.split(',')[0]?.trim().toLowerCase() === 'https';
}

/**
 * Set the language cookie, then return to the page that asked for it.
 *
 * Next 15's `cookies()` and `headers()` are asynchronous - `cookies().set(...)` would be a
 * call on a Promise and would throw at runtime.
 *
 * Nothing is written until *both* fields pass. A request whose `locale` is not one we ship,
 * or whose `next` breaks the path rules above, came from a tampered form rather than from the
 * page, so it gets no cookie and no vote on where to go: the visitor is sent to `/` and keeps
 * whatever preference was already stored. Writing the default over the stored value would let
 * any forged POST silently reset a reader's language.
 *
 * `redirect()` must stay outside any `try`: it ends the request by throwing `NEXT_REDIRECT`,
 * and a `catch` would swallow it into "I clicked and nothing happened".
 */
export async function switchLandingLocale(formData: FormData): Promise<void> {
  const locale = normalizeLocale(formData.get('locale'));
  const next = safeNextPath(formData.get('next'));
  if (locale === null || next === null) redirect('/');
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: LOCALE_COOKIE_MAX_AGE_S,
    sameSite: 'lax',
    secure: await isSecureRequest(),
  });
  redirect(next);
}
