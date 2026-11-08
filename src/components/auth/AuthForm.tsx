'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Tabs } from '@/components/ui/Tabs';
import { cn } from '@/components/ui/cn';
import { submitAuthForm, shouldRefreshCaptcha } from '@/components/auth/auth-submit';
import { CaptchaField } from '@/components/auth/CaptchaField';
import { PasswordField } from '@/components/auth/PasswordField';
import { useCaptcha } from '@/components/auth/use-captcha';
import {
  DISPLAY_NAME_LABEL_KEY,
  PASSWORD_HINT_KEY,
  PASSWORD_LABEL_KEY,
  REGISTER_TAB_KEY,
  REGISTER_TITLE_KEY,
  REGISTRATION_CLOSED_REASON_KEY,
  SIGN_IN_TAB_KEY,
  SIGN_IN_TITLE_KEY,
  USERNAME_HINT_KEY,
  USERNAME_LABEL_KEY,
} from '@/components/auth/messages';
import {
  EMPTY_AUTH_VALUES,
  emptyAuthErrors,
  firstInvalidField,
  validationMessageParams,
  type AuthFormErrors,
  type AuthFormValues,
} from '@/components/auth/validation';
import type { AuthMode, UserPublic } from '@/components/console/types';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

export interface AuthFormProps {
  /** Active tab; owned by the caller so the dialog and `/login` can share it. */
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  /** C-AUTH-WIRE `registration.enabled` - the register tab is disabled when false. */
  registrationEnabled: boolean;
  /** Called with the account once the server has accepted the credentials. */
  onAuthenticated: (user: UserPublic) => void;
  /** Optional announcement above the fields (e.g. an expired session). */
  notice?: string | null;
  /** Move focus to the username field on mount (the dialog does, the page does not). */
  autoFocus?: boolean;
  /** Lets the host freeze dismissal while a submit is in flight. */
  onPendingChange?: (pending: boolean) => void;
  className?: string;
}

/** Card-level notes (registration closed, trust lines) share one tone. */
const NOTE_CLASS =
  'rounded-md border border-border bg-surface-2 px-2.5 py-2 text-[11px] leading-4 text-muted';
/** Session-expired style announcement. */
const INFO_CLASS =
  'rounded-md border border-brand/40 bg-[color:var(--brand-soft)] px-2.5 py-2 ' +
  'text-xs leading-5 text-text';
/** Form-level failure banner. */
const ALERT_CLASS =
  'rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-2.5 py-2 ' +
  'text-xs leading-5 text-danger';

/** The account form shared by the sign-in dialog and the `/login` fallback. */
export function AuthForm({
  mode,
  onModeChange,
  registrationEnabled,
  onAuthenticated,
  notice = null,
  autoFocus = false,
  onPendingChange,
  className,
}: AuthFormProps): ReactNode {
  const { t } = useI18n();
  const [values, setValues] = useState<AuthFormValues>(EMPTY_AUTH_VALUES);
  const [errors, setErrors] = useState<AuthFormErrors>(emptyAuthErrors);
  const [pending, setPending] = useState(false);
  const captcha = useCaptcha(true);
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const displayNameRef = useRef<HTMLInputElement | null>(null);
  const captchaRef = useRef<HTMLInputElement | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    onPendingChange?.(pending);
  }, [onPendingChange, pending]);

  useEffect(() => {
    if (autoFocus) usernameRef.current?.focus();
  }, [autoFocus, mode]);

  // Switching tabs must not carry a stale password, answer or message across.
  useEffect(() => {
    setValues((current) => ({ ...current, password: '', displayName: '', captchaAnswer: '' }));
    setErrors(emptyAuthErrors());
  }, [mode]);

  const setField = useCallback((field: keyof AuthFormValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    // Typing clears the message attached to that control (and the form banner).
    setErrors((current) => ({
      ...current,
      [field]: null,
      form: null,
      serverDetail: null,
      serverDetailField: null,
    }));
  }, []);

  const focusFirstInvalid = useCallback((next: AuthFormErrors) => {
    const field = firstInvalidField(next);
    if (field === 'username') usernameRef.current?.focus();
    else if (field === 'password') passwordRef.current?.focus();
    else if (field === 'displayName') displayNameRef.current?.focus();
    else if (field === 'captchaAnswer') captchaRef.current?.focus();
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (pending) return;
      setPending(true);
      const outcome = await submitAuthForm({
        mode,
        values,
        challengeId: captcha.challenge?.challengeId ?? null,
      });
      if (!mounted.current) return;
      setPending(false);
      if (outcome.ok) {
        setValues((current) => ({ ...current, password: '', captchaAnswer: '' }));
        setErrors(emptyAuthErrors());
        onAuthenticated(outcome.user);
        return;
      }
      setErrors(outcome.errors);
      setValues((current) => ({ ...current, captchaAnswer: '' }));
      // A verified captcha is single-use, so every failed attempt needs a new code.
      if (shouldRefreshCaptcha(outcome)) captcha.refresh();
      focusFirstInvalid(outcome.errors);
    },
    [captcha, focusFirstInvalid, mode, onAuthenticated, pending, values],
  );

  /** Resolve a field message with the numbers it needs (`{min}`, `{max}`). */
  const fieldMessage = useCallback(
    (key: MessageKey | null): string | null => {
      if (key === null) return null;
      return t(key, validationMessageParams(key));
    },
    [t],
  );

  /**
   * A field message, plus the server's own sentence when it belongs to this control.
   * Both are shown because they answer different questions ("what is wrong" in the
   * operator's language, "what the gateway said" verbatim).
   */
  const controlMessage = useCallback(
    (
      field: 'username' | 'password' | 'displayName' | 'captcha' | 'form',
      key: MessageKey | null,
    ) => {
      const text = fieldMessage(key);
      if (text === null) return null;
      if (errors.serverDetailField === field && errors.serverDetail !== null) {
        return `${text} ${errors.serverDetail}`;
      }
      return text;
    },
    [errors.serverDetail, errors.serverDetailField, fieldMessage],
  );

  const submittingLabel = mode === 'login' ? t('auth.signingIn') : t('auth.creatingAccount');
  const submitIcon =
    mode === 'login' ? (
      <LogIn size={14} aria-hidden="true" />
    ) : (
      <UserPlus size={14} aria-hidden="true" />
    );

  return (
    <div className={cn('space-y-4', className)}>
      <Tabs<AuthMode>
        items={[
          { value: 'login', label: t(SIGN_IN_TAB_KEY) },
          { value: 'register', label: t(REGISTER_TAB_KEY), disabled: !registrationEnabled },
        ]}
        value={mode}
        onChange={onModeChange}
        label={t('auth.tabsLabel')}
        variant="segmented"
        size="md"
        className="w-full"
      />

      {registrationEnabled ? null : (
        <p className={NOTE_CLASS}>{t(REGISTRATION_CLOSED_REASON_KEY)}</p>
      )}

      {notice ? (
        <p role="status" className={INFO_CLASS}>
          {notice}
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        noValidate
        aria-busy={pending || undefined}
        className="space-y-3"
      >
        {errors.form ? (
          <p role="alert" className={ALERT_CLASS}>
            {controlMessage('form', errors.form)}
          </p>
        ) : null}

        <Field
          label={t(USERNAME_LABEL_KEY)}
          error={controlMessage('username', errors.username)}
          hint={t(USERNAME_HINT_KEY)}
          required
        >
          {({ id, describedBy }) => (
            <Input
              id={id}
              ref={usernameRef}
              name="username"
              value={values.username}
              onChange={(event) => {
                setField('username', event.target.value);
              }}
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('auth.placeholder.username')}
              invalid={errors.username !== null}
              aria-describedby={describedBy}
              disabled={pending}
            />
          )}
        </Field>

        <Field
          label={t(PASSWORD_LABEL_KEY)}
          error={controlMessage('password', errors.password)}
          hint={mode === 'register' ? t(PASSWORD_HINT_KEY) : undefined}
          required
        >
          {({ id, describedBy }) => (
            <PasswordField
              id={id}
              describedBy={describedBy}
              inputRef={passwordRef}
              value={values.password}
              onChange={(value) => {
                setField('password', value);
              }}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              invalid={errors.password !== null}
              disabled={pending}
              placeholder={
                mode === 'login'
                  ? t('auth.placeholder.passwordSignIn')
                  : t('auth.placeholder.passwordRegister')
              }
            />
          )}
        </Field>

        {mode === 'register' ? (
          <Field
            label={t(DISPLAY_NAME_LABEL_KEY)}
            error={controlMessage('displayName', errors.displayName)}
            hint={t('auth.fields.displayNameHint')}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                ref={displayNameRef}
                name="displayName"
                value={values.displayName}
                onChange={(event) => {
                  setField('displayName', event.target.value);
                }}
                autoComplete="nickname"
                spellCheck={false}
                placeholder={t('auth.placeholder.displayName')}
                invalid={errors.displayName !== null}
                aria-describedby={describedBy}
                disabled={pending}
              />
            )}
          </Field>
        ) : null}

        <CaptchaField
          challenge={captcha.challenge}
          loading={captcha.loading}
          loadError={fieldMessage(captcha.error)}
          onRefresh={captcha.refresh}
          value={values.captchaAnswer}
          onChange={(value) => {
            setField('captchaAnswer', value);
          }}
          error={controlMessage('captcha', errors.captcha)}
          disabled={pending}
          inputRef={captchaRef}
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          loading={pending}
          loadingLabel={submittingLabel}
          leftIcon={submitIcon}
        >
          {mode === 'login' ? t(SIGN_IN_TITLE_KEY) : t(REGISTER_TITLE_KEY)}
        </Button>
      </form>
    </div>
  );
}
