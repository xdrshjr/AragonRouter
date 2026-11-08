/**
 * Operator-facing copy of the account layer, as i18n keys.
 *
 * Every string the sign-in dialog, the `/login` fallback and the console masks show is
 * declared here as a key, so the wording cannot drift between the three places that render
 * the same form - and so the one place that owns the text is the dictionary. Components
 * resolve them with `t(...)`; nothing in this file is display text any more.
 *
 * The `_KEY` suffix is the contract: a constant without it would be a literal, and the
 * coverage test in `tests/ui/i18n-coverage.test.ts` would flag it as untranslated copy.
 */

import type { MessageKey } from '@/i18n/types';

/** Dialog and page heading while signing in. */
export const SIGN_IN_TITLE_KEY: MessageKey = 'auth.signInTitle';

/** Dialog and page heading while creating an account. */
export const REGISTER_TITLE_KEY: MessageKey = 'auth.registerTitle';

/** Tab labels. */
export const SIGN_IN_TAB_KEY: MessageKey = 'auth.signInTab';
export const REGISTER_TAB_KEY: MessageKey = 'auth.registerTab';

/** Shown when the visitor switched to the register tab while sign-ups are closed. */
export const REGISTRATION_CLOSED_REASON_KEY: MessageKey = 'auth.registrationClosedReason';

/** Client-side and server-side failure copy (kept out of the components). */
export const CREDENTIAL_FAILED_MESSAGE_KEY: MessageKey = 'auth.credentialFailed';
export const CAPTCHA_FAILED_MESSAGE_KEY: MessageKey = 'auth.captchaFailed';
export const CAPTCHA_NOT_READY_MESSAGE_KEY: MessageKey = 'auth.captchaNotReady';
export const REGISTRATION_CLOSED_MESSAGE_KEY: MessageKey = 'auth.registrationClosed';
export const THROTTLED_MESSAGE_KEY: MessageKey = 'auth.throttled';
export const NETWORK_FAILED_MESSAGE_KEY: MessageKey = 'auth.networkFailed';
export const GENERIC_FAILED_MESSAGE_KEY: MessageKey = 'auth.genericFailed';

/** Announcement shown inside the dialog when the old session expired. */
export const SESSION_EXPIRED_NOTICE_KEY: MessageKey = 'auth.sessionExpiredNotice';

/** Guest shell mask. */
export const GUEST_MASK_TITLE_KEY: MessageKey = 'shell.guestMask.title';
export const GUEST_MASK_DESCRIPTION_KEY: MessageKey = 'shell.guestMask.description';
export const GUEST_MASK_ACTION_KEY: MessageKey = 'shell.guestMask.action';
export const GUEST_MASK_REGISTER_ACTION_KEY: MessageKey = 'shell.guestMask.registerAction';

/**
 * Signed-in `member` mask (shown on administrator-only pages and unknown paths).
 *
 * The copy has to state *why this page* is closed rather than claiming the whole
 * console is: since C-SHELL a member really owns the overview, logs, models, settings
 * and credentials pages, and a notice that says "every panel is admin-only" would be
 * the wrong reason for the right refusal.
 */
export const ADMIN_REQUIRED_TITLE_KEY: MessageKey = 'shell.adminRequired.title';
export const ADMIN_REQUIRED_DESCRIPTION_KEY: MessageKey = 'shell.adminRequired.description';
/** Label above the list of pages a member may open from the mask. */
export const ADMIN_REQUIRED_SELF_SERVICE_LABEL_KEY: MessageKey =
  'shell.adminRequired.selfServiceLabel';

/** Field labels and hints. */
export const USERNAME_LABEL_KEY: MessageKey = 'auth.fields.username';
export const PASSWORD_LABEL_KEY: MessageKey = 'auth.fields.password';
export const DISPLAY_NAME_LABEL_KEY: MessageKey = 'auth.fields.displayName';
export const CAPTCHA_LABEL_KEY: MessageKey = 'auth.fields.captcha';
export const CAPTCHA_HINT_KEY: MessageKey = 'auth.fields.captchaHint';
export const USERNAME_HINT_KEY: MessageKey = 'auth.fields.usernameHint';
export const PASSWORD_HINT_KEY: MessageKey = 'auth.fields.passwordHint';
