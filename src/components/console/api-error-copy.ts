/**
 * Display-side mapping of the transport's two fixed messages.
 *
 * `/api/**` copy stays English: the same response body is read by curl scripts, integration
 * tests and external clients, so the API cannot start answering in the caller's language
 * without becoming a different contract per request. The console therefore translates at
 * the *display* edge, and only for the two messages it knows by identity.
 *
 * Import from the barrel, never from `@/components/console/api/transport`: the
 * `no caller reaches a block file` rule in `tests/ui/pages.test.ts` treats a deep path into
 * that directory as a violation.
 */

import { ADMIN_REQUIRED_MESSAGE, SESSION_EXPIRED_MESSAGE } from '@/components/console/api';
import type { Translate } from '@/i18n/types';

/**
 * Translate one transport message, leaving anything else untouched.
 *
 * Comparison is exact (`===`) rather than `includes`: an upstream error that happens to
 * contain "your session has expired" must not be rewritten into our own sentence. Anything
 * we do not recognize is returned verbatim - that residual English is documented as a known
 * limitation rather than papered over.
 */
export function localizeApiError(t: Translate, message: string): string {
  if (message === SESSION_EXPIRED_MESSAGE) return t('api.sessionExpired');
  if (message === ADMIN_REQUIRED_MESSAGE) return t('api.adminRequired');
  return message;
}

/** Every transport message constant the mapping above knows about, for the AC-8 test. */
export const TRANSLATABLE_TRANSPORT_MESSAGES: readonly string[] = [
  SESSION_EXPIRED_MESSAGE,
  ADMIN_REQUIRED_MESSAGE,
];
