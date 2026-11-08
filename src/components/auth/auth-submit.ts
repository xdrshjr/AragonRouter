/**
 * One sign-in / sign-up submission, end to end but without React.
 *
 * The dialog and the `/login` fallback both call {@link submitAuthForm}, so the
 * two entry points cannot behave differently: same validation, same request, same
 * error mapping, same "the challenge is burned, fetch a new one" decision.
 *
 * The transport functions and the translator are injected (defaulting to the real client
 * and to English), so the whole pipeline can be driven against the real route handlers in
 * `tests/ui/auth-flow.test.tsx` without mounting a component. Failures are returned as
 * message **keys**; the caller renders them.
 */

import {
  ApiError,
  isAbortError,
  isForbidden,
  isUnauthorized,
  login,
  register,
} from '@/components/console/api';
import type { LoginInput, RegisterInput, UserPublic } from '@/components/console/types';
import {
  CAPTCHA_FAILED_MESSAGE_KEY,
  CAPTCHA_NOT_READY_MESSAGE_KEY,
  CREDENTIAL_FAILED_MESSAGE_KEY,
  GENERIC_FAILED_MESSAGE_KEY,
  NETWORK_FAILED_MESSAGE_KEY,
  REGISTRATION_CLOSED_MESSAGE_KEY,
  THROTTLED_MESSAGE_KEY,
} from '@/components/auth/messages';
import {
  emptyAuthErrors,
  hasAuthErrors,
  validateAuthForm,
  type AuthFormErrors,
  type AuthFormValues,
} from '@/components/auth/validation';
import type { AuthMode } from '@/components/console/types';
import type { MessageKey } from '@/i18n/types';

/** What the form hands over: the values, the mode and the live challenge id. */
export interface AuthSubmission {
  mode: AuthMode;
  values: AuthFormValues;
  /** `null` while the captcha is still loading; the submit is refused locally. */
  challengeId: string | null;
}

export type AuthSubmitOutcome =
  | { ok: true; user: UserPublic }
  | { ok: false; errors: AuthFormErrors; status: number };

/** The two transport calls, injectable for tests and for future retry policies. */
export interface AuthSubmitDeps {
  login: (input: LoginInput) => Promise<UserPublic>;
  register: (input: RegisterInput) => Promise<UserPublic>;
}

export const defaultAuthSubmitDeps: AuthSubmitDeps = { login, register };

type FieldName = 'username' | 'password' | 'displayName' | 'form';

/** Fill one field while keeping every other message as it was. */
function fieldError(
  field: FieldName,
  key: MessageKey,
  detail: string | null = null,
): AuthFormErrors {
  if (field === 'form') return formError(key, detail);
  return {
    ...emptyAuthErrors(),
    [field]: key,
    serverDetail: detail,
    serverDetailField: detail === null ? null : field,
  };
}

/** The whole result is one form-level message. */
function formError(key: MessageKey, detail: string | null = null): AuthFormErrors {
  return {
    ...emptyAuthErrors(),
    form: key,
    serverDetail: detail,
    serverDetailField: detail === null ? null : 'form',
  };
}

/**
 * Translate a failed request into inline message keys.
 *
 * Order matters: a captcha failure also mentions nothing else, a taken username
 * belongs on the username field, and a password-policy rejection belongs on the
 * password field. Everything else is a form-level announcement.
 *
 * The two branches that keep the *server's* wording (`password`, `displayName`) accept
 * English from `/api/**` on purpose: the API is a machine contract and is not localized
 * (see README §15). They are the documented residual, not an oversight.
 */
export function describeAuthFailure(error: unknown, mode: AuthMode): AuthFormErrors {
  if (isAbortError(error)) return formError(GENERIC_FAILED_MESSAGE_KEY);
  if (!(error instanceof ApiError)) {
    const detail = error instanceof Error ? error.message.trim() : '';
    return formError(GENERIC_FAILED_MESSAGE_KEY, detail.length > 0 ? detail : null);
  }
  if (error.status === 403) return formError(REGISTRATION_CLOSED_MESSAGE_KEY);
  if (error.status === 429) return formError(THROTTLED_MESSAGE_KEY);
  if (error.status === 0 || error.kind === 'network') return formError(NETWORK_FAILED_MESSAGE_KEY);
  if (isUnauthorized(error)) {
    return formError(mode === 'login' ? CREDENTIAL_FAILED_MESSAGE_KEY : GENERIC_FAILED_MESSAGE_KEY);
  }
  if (isForbidden(error)) return formError(REGISTRATION_CLOSED_MESSAGE_KEY);
  const message = error.message.toLowerCase();
  if (message.includes('captcha')) {
    return {
      ...emptyAuthErrors(),
      captcha: CAPTCHA_FAILED_MESSAGE_KEY,
      form: CAPTCHA_FAILED_MESSAGE_KEY,
    };
  }
  if (message.includes('username is already taken')) {
    return fieldError('username', 'auth.usernameTaken');
  }
  if (message.includes('password')) {
    // A policy the server enforces and the client does not: our headline on the control,
    // the server's sentence beside it, so the operator still reads what was wrong.
    return fieldError('password', GENERIC_FAILED_MESSAGE_KEY, error.message);
  }
  if (message.includes('displayname')) {
    return fieldError('displayName', GENERIC_FAILED_MESSAGE_KEY, error.message);
  }
  return formError(GENERIC_FAILED_MESSAGE_KEY, error.message);
}

/** Build the wire body without ever sending an unvalidated value. */
function buildInput(
  mode: AuthMode,
  values: AuthFormValues,
  challengeId: string,
): LoginInput | RegisterInput {
  const base: LoginInput = {
    username: values.username.trim(),
    password: values.password,
    challengeId,
    captchaAnswer: values.captchaAnswer.trim(),
  };
  if (mode === 'login') return base;
  return { ...base, displayName: values.displayName.trim() };
}

/**
 * Run one submission.
 *
 * Local validation runs first, so an obviously bad form never spends a captcha;
 * a missing challenge is refused with an actionable message instead of a request
 * that the server would answer 400 to.
 */
export async function submitAuthForm(
  submission: AuthSubmission,
  deps: AuthSubmitDeps = defaultAuthSubmitDeps,
): Promise<AuthSubmitOutcome> {
  const { mode, values, challengeId } = submission;
  const validation = validateAuthForm(mode, values);
  if (hasAuthErrors(validation)) return { ok: false, errors: validation, status: 0 };
  if (!challengeId) {
    return { ok: false, errors: formError(CAPTCHA_NOT_READY_MESSAGE_KEY), status: 0 };
  }

  const input = buildInput(mode, values, challengeId);
  try {
    const user = mode === 'login'
      ? await deps.login(input as LoginInput)
      : await deps.register(input as RegisterInput);
    return { ok: true, user };
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 0;
    return { ok: false, errors: describeAuthFailure(error, mode), status };
  }
}

/**
 * A failed attempt always needs a new challenge: a correct captcha is consumed by
 * the successful verification, so the code the visitor typed can never be reused.
 */
export function shouldRefreshCaptcha(outcome: AuthSubmitOutcome): boolean {
  return !outcome.ok;
}
