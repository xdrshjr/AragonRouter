/**
 * Client-side validation for the sign-in / sign-up form.
 *
 * The server stays the authority (`src/lib/password.ts` enforces the same policy
 * inside `createUser`); these checks exist so a visitor gets an inline message
 * instead of a round-trip, and so an empty or malformed value never leaves the
 * browser. The limits below are a mirror of the gateway rules, which
 * `tests/ui/auth-flow.test.tsx` pins against the real handlers.
 *
 * Each function returns a **message key**, not a sentence: the text depends on the
 * language of the person looking at the form, which is a render-time concern. The
 * component resolves it with `t(...)`.
 */

import type { AuthMode } from '@/components/console/types';
import type { MessageKey } from '@/i18n/types';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;
export const PASSWORD_MIN_LENGTH = 8;
export const DISPLAY_NAME_MAX_LENGTH = 64;
export const CAPTCHA_ANSWER_MAX_LENGTH = 16;

/** Usernames may not look like a path segment or a header. */
const USERNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
/** Fragments shorter than this are not searched for inside the password. */
const MIN_NAME_FRAGMENT_LENGTH = 3;

export interface AuthFormValues {
  username: string;
  password: string;
  displayName: string;
  captchaAnswer: string;
}

/** One entry per control, plus a form-level message. Values are dictionary keys. */
export interface AuthFormErrors {
  username: MessageKey | null;
  password: MessageKey | null;
  displayName: MessageKey | null;
  captcha: MessageKey | null;
  form: MessageKey | null;
  /**
   * The server's own sentence when it refused a value the client could not check (a
   * password policy the gateway tightened, for instance), plus the control it belongs to.
   * `/api/**` copy is not localized by design, so this stays English - see README §15 -
   * but it is shown next to our own translated headline instead of replacing it.
   */
  serverDetail: string | null;
  serverDetailField: 'username' | 'password' | 'displayName' | 'form' | null;
}

export const EMPTY_AUTH_VALUES: AuthFormValues = {
  username: '',
  password: '',
  displayName: '',
  captchaAnswer: '',
};

export function emptyAuthErrors(): AuthFormErrors {
  return {
    username: null,
    password: null,
    displayName: null,
    captcha: null,
    form: null,
    serverDetail: null,
    serverDetailField: null,
  };
}

/** True when any control (or the form itself) carries a message. */
export function hasAuthErrors(errors: AuthFormErrors): boolean {
  return (
    errors.username !== null ||
    errors.password !== null ||
    errors.displayName !== null ||
    errors.captcha !== null ||
    errors.form !== null
  );
}

/**
 * Name fragments a password must not contain: the whole username and every
 * word of at least three characters, lowercased - the same split the gateway uses
 * so a password accepted here is not rejected there.
 */
export function usernameFragments(username: string): string[] {
  const lower = username.trim().toLowerCase();
  const fragments = new Set<string>();
  if (lower.length >= MIN_NAME_FRAGMENT_LENGTH) fragments.add(lower);
  for (const part of lower.split(/[^a-z0-9]+/)) {
    if (part.length >= MIN_NAME_FRAGMENT_LENGTH) fragments.add(part);
  }
  const withoutDigits = lower.replace(/[0-9]+$/, '');
  if (withoutDigits.length >= MIN_NAME_FRAGMENT_LENGTH) fragments.add(withoutDigits);
  return [...fragments];
}

/** `null` when acceptable, otherwise the key of the message shown under the field. */
export function validateUsernameInput(raw: unknown): MessageKey | null {
  if (typeof raw !== 'string') return 'auth.validation.usernameRequired';
  const username = raw.trim();
  if (username.length === 0) return 'auth.validation.usernameRequired';
  if (username.length < USERNAME_MIN_LENGTH) return 'auth.validation.usernameTooShort';
  if (username.length > USERNAME_MAX_LENGTH) return 'auth.validation.usernameTooLong';
  if (!USERNAME_PATTERN.test(username)) return 'auth.validation.usernamePattern';
  return null;
}

/**
 * Password rules.
 *
 * Signing in only requires something to send - the server decides whether it is
 * right, and echoing a policy back at an existing account would leak it. Creating
 * an account mirrors the policy so the visitor is not told "too weak" by a 400.
 */
export function validatePasswordInput(
  raw: unknown,
  options: { mode: AuthMode; username: string },
): MessageKey | null {
  if (typeof raw !== 'string' || raw.length === 0) return 'auth.validation.passwordRequired';
  if (options.mode === 'login') return null;
  if (raw.length < PASSWORD_MIN_LENGTH) return 'auth.validation.passwordTooShort';
  if (!/\p{L}/u.test(raw)) return 'auth.validation.passwordLetter';
  if (!/[0-9]/.test(raw)) return 'auth.validation.passwordDigit';
  const haystack = raw.toLowerCase();
  if (usernameFragments(options.username).some((fragment) => haystack.includes(fragment))) {
    return 'auth.validation.passwordContainsName';
  }
  return null;
}

/** The display name is optional; only its budget and control characters matter. */
export function validateDisplayNameInput(raw: unknown): MessageKey | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return 'auth.validation.displayNameInvalid';
  const trimmed = raw.trim();
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) return 'auth.validation.displayNameTooLong';
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return 'auth.validation.displayNameControl';
  return null;
}

/** The captcha answer is short; a wrong answer is the server's call. */
export function validateCaptchaInput(raw: unknown): MessageKey | null {
  if (typeof raw !== 'string') return 'auth.validation.captchaRequired';
  const answer = raw.trim();
  if (answer.length === 0) return 'auth.validation.captchaRequired';
  if (answer.length > CAPTCHA_ANSWER_MAX_LENGTH) return 'auth.validation.captchaTooLong';
  return null;
}

/** Validate the whole form for the given mode. */
export function validateAuthForm(mode: AuthMode, values: AuthFormValues): AuthFormErrors {
  return {
    username: validateUsernameInput(values.username),
    password: validatePasswordInput(values.password, { mode, username: values.username }),
    displayName: mode === 'register' ? validateDisplayNameInput(values.displayName) : null,
    captcha: validateCaptchaInput(values.captchaAnswer),
    form: null,
    serverDetail: null,
    serverDetailField: null,
  };
}

/** The control that should receive focus after a failed validation. */
export function firstInvalidField(errors: AuthFormErrors): keyof AuthFormValues | null {
  if (errors.username) return 'username';
  if (errors.password) return 'password';
  if (errors.displayName) return 'displayName';
  if (errors.captcha) return 'captchaAnswer';
  return null;
}

/**
 * Interpolation values for a validation key.
 *
 * The length messages carry their limit, so the number stays in one place
 * (`USERNAME_MIN_LENGTH` and friends) instead of being baked into the sentence. The
 * caller passes the result straight into `t(key, params)`.
 */
export function validationMessageParams(key: MessageKey | null): Record<string, number> {
  switch (key) {
    case 'auth.validation.usernameTooShort':
      return { min: USERNAME_MIN_LENGTH };
    case 'auth.validation.usernameTooLong':
      return { max: USERNAME_MAX_LENGTH };
    case 'auth.validation.passwordTooShort':
      return { min: PASSWORD_MIN_LENGTH };
    case 'auth.validation.displayNameTooLong':
      return { max: DISPLAY_NAME_MAX_LENGTH };
    case 'auth.validation.captchaTooLong':
      return { max: CAPTCHA_ANSWER_MAX_LENGTH };
    default:
      return {};
  }
}
