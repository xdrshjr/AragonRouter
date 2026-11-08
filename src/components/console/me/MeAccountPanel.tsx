'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { KeyRound, Laptop, LogOut, Moon, Palette, ShieldCheck, Sun, UserRound } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Field, Input } from '@/components/ui/Input';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMessage,
  TableRow,
} from '@/components/ui/Table';
import { useToast } from '@/components/ui/Toast';
import { useAuth, useOptionalAuth } from '@/components/auth/auth-context';
import { validatePasswordInput } from '@/components/auth/validation';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  changePassword,
  isUnauthorized,
  listMySessions,
  revokeMySession,
  type ApiError,
} from '@/components/console/api';
import {
  applyTheme,
  persistTheme,
  readStoredTheme,
  DEFAULT_THEME,
} from '@/components/console/theme';
import { formatDateTime, formatDateTimeShort } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import { readTier, roleLabel, tierSummary } from '@/components/console/users/user-copy';
import type { ThemeName, UserSessionPublic } from '@/components/console/types';
import {
  ME_ACCOUNT_TITLE,
  ME_PASSWORD_CONFIRM_LABEL,
  ME_PASSWORD_CONFIRM_MISMATCH,
  ME_PASSWORD_CURRENT_LABEL,
  ME_PASSWORD_CURRENT_REQUIRED,
  ME_PASSWORD_DIALOG_DESCRIPTION,
  ME_PASSWORD_DIALOG_TITLE,
  ME_PASSWORD_NEW_LABEL,
  ME_PASSWORD_SUCCESS_DESCRIPTION,
  ME_PASSWORD_SUCCESS_TITLE,
  ME_SESSIONS_EMPTY_DESCRIPTION,
  ME_SESSIONS_EMPTY_TITLE,
  ME_SESSIONS_FAILURE_TITLE,
  ME_SESSION_EXPIRED_TITLE,
  ME_SESSION_REVOKE_CURRENT_TITLE,
  ME_SESSION_REVOKE_SUCCESS_TITLE,
  ME_SESSION_REVOKE_TITLE,
  ME_THEME_OPTIONS,
  describeMeFailure,
  describePasswordFailure,
  isCurrentSession,
  meTierBadge,
  sessionDeviceLabel,
  sortMySessions,
} from '@/components/console/me/me-copy';

export interface MeThemeViewProps {
  /** The theme currently applied to `<html>`. */
  theme: ThemeName;
  onChange: (theme: ThemeName) => void;
}

/**
 * Theme switch for the account page (C10 tokens, no palette of its own).
 *
 * A pair of pressed-state buttons rather than the compact rail toggle: on a settings
 * page the choice is a labelled setting, and `aria-pressed` states which one is on.
 */
export function MeThemeView({ theme, onChange }: MeThemeViewProps): ReactNode {
  return (
    <Card>
      <CardTitle
        eyebrow="Appearance"
        description={
          'Stored in this browser only. The console defaults to dark and the light ' +
          'palette uses the same tokens.'
        }
      >
        <span className="inline-flex items-center gap-1.5">
          <Palette size={14} aria-hidden="true" className="text-brand" />
          Theme
        </span>
      </CardTitle>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Theme">
        {ME_THEME_OPTIONS.map((option) => (
          <Button
            key={option.value}
            variant={theme === option.value ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={theme === option.value}
            onClick={() => {
              onChange(option.value);
            }}
            leftIcon={
              option.value === 'dark' ? (
                <Moon size={13} aria-hidden="true" />
              ) : (
                <Sun size={13} aria-hidden="true" />
              )
            }
          >
            {option.label}
          </Button>
        ))}
        <span className="text-[11px] leading-4 text-muted">
          Current: <span className="text-text">{theme === 'light' ? 'Light' : 'Dark'}</span>
        </span>
      </div>
    </Card>
  );
}

export interface MeSessionsViewProps {
  /** `null` until the first answer arrives. */
  sessions: readonly UserSessionPublic[] | null;
  loading: boolean;
  fetching: boolean;
  error: ApiError | null;
  /** Id of the session whose revocation is in flight. */
  pendingSessionId: string | null;
  onRetry: () => void;
  onRevoke: (session: UserSessionPublic) => void;
}

/**
 * The device list (`GET /api/me/sessions` + `DELETE /api/me/sessions/[id]`).
 *
 * The session the member is reading the page in is marked and its action says what
 * it does ("Sign out and leave"), because revoking it ends this console session too.
 */
export function MeSessionsView({
  sessions,
  loading,
  fetching,
  error,
  pendingSessionId,
  onRetry,
  onRevoke,
}: MeSessionsViewProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const mountedInShell = useOptionalAuth() !== null;

  // Inside the shell a 401 is answered by `AuthGuard` through the transport's expiry
  // signal (guest view plus the sign-in dialog), so the card is withdrawn instead of
  // showing an error behind the form. Detached - no provider, so nothing reacts to that
  // signal - the card must explain itself, and the failure branch below words it as an
  // expired session rather than a broken device table.
  if (error !== null && isUnauthorized(error) && mountedInShell) return null;

  const sessionExpired = error !== null && isUnauthorized(error);
  const rows = sessions === null ? null : sortMySessions(sessions);
  const isEmpty = rows !== null && rows.length === 0;

  return (
    <Card flush className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
        <CardTitle
          eyebrow="Devices"
          // Failure first, exactly like the body: a header that says "Reading…" over a
          // card that says "unavailable" is a promise the page cannot keep.
          description={
            error !== null
              ? 'The devices of this account could not be read.'
              : rows === null
                ? 'Reading the sessions of this account.'
                : `${rows.length} active session${rows.length === 1 ? '' : 's'}.`
          }
        >
          <span className="inline-flex items-center gap-1.5">
            <Laptop size={14} aria-hidden="true" className="text-brand" />
            Signed-in devices
          </span>
        </CardTitle>
        <Button
          variant="ghost"
          size="sm"
          onClick={onRetry}
          loading={fetching}
          loadingLabel="Refreshing"
        >
          Refresh
        </Button>
      </div>

      {error !== null ? (
        <div className="p-4">
          <ErrorState
            compact
            title={sessionExpired ? ME_SESSION_EXPIRED_TITLE : ME_SESSIONS_FAILURE_TITLE}
            message={describeMeFailure(error)}
            action={
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Try again
              </Button>
            }
          />
        </div>
      ) : loading || rows === null ? (
        <LoadingBlock label="Loading your devices" />
      ) : isEmpty ? (
        <EmptyState
          icon={<Laptop size={18} aria-hidden="true" />}
          title={ME_SESSIONS_EMPTY_TITLE}
          description={ME_SESSIONS_EMPTY_DESCRIPTION}
        />
      ) : (
        <Table minWidth={820} caption="Your signed-in devices">
          <TableHeader>
            <TableRow>
              <TableHead>Device</TableHead>
              <TableHead>Signed in</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead>State</TableHead>
              <TableHead align="right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableMessage colSpan={6}>{ME_SESSIONS_EMPTY_TITLE}</TableMessage>
            ) : (
              rows.map((session) => {
                const current = isCurrentSession(session);
                return (
                  <TableRow key={session.id} hover>
                    <TableCell className="max-w-[18rem]">
                      <span
                        className="block truncate text-sm text-text"
                        title={sessionDeviceLabel(session)}
                      >
                        {sessionDeviceLabel(session)}
                      </span>
                      <span className="mono text-[11px] text-muted">
                        {session.ip ?? 'no address'}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted" title={session.createdAt}>
                      {formatDateTimeShort(session.createdAt)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted" title={session.lastSeenAt}>
                      {formatRelativeIn(t, session.lastSeenAt, now)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted" title={session.expiresAt}>
                      {formatDateTime(session.expiresAt)}
                    </TableCell>
                    <TableCell>
                      {current ? (
                        <Badge tone="brand" dot>
                          This device
                        </Badge>
                      ) : (
                        <Badge tone="neutral" dot>
                          Active
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        variant={current ? 'danger' : 'secondary'}
                        size="sm"
                        onClick={() => {
                          onRevoke(session);
                        }}
                        loading={pendingSessionId === session.id}
                        loadingLabel="Revoking"
                        leftIcon={<LogOut size={13} aria-hidden="true" />}
                      >
                        {current ? 'Sign out and leave' : 'Sign out'}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

/**
 * `/console/settings` for a signed-in `member` (C-ME-API + C-AUTH-WIRE).
 *
 * Three things a member can do here, and nothing else:
 *   - change the account password through the existing `POST /api/auth/password`
 *     (the server re-verifies the current password and revokes every other device);
 *   - see the devices the account is signed in on and sign any of them out
 *     (`GET`/`DELETE /api/me/sessions/**`);
 *   - switch the console theme (local storage, no request).
 *
 * Every network call goes through the me scope of the single console client, so this
 * panel issues no `/api/admin/**` request at any point in its life cycle.
 */
export function MeAccountPanel(): ReactNode {
  const auth = useAuth();
  const toast = useToast();
  const sessions = useAdminQuery(listMySessions, []);
  const revoke = useAsyncAction();
  const password = useAsyncAction();

  const [theme, setTheme] = useState<ThemeName>(DEFAULT_THEME);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<UserSessionPublic | null>(null);
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);

  useSessionExpiryRedirect(sessions.error);
  // Mutations surface their own 401 through the transport signal; watching the action
  // errors keeps this panel honest when it is mounted without the shell.
  useSessionExpiryRedirect(revoke.error);
  useSessionExpiryRedirect(password.error);

  // Reading the stored theme in an effect keeps the first client render identical to
  // the server HTML (the boot script in the layout already applied the class).
  useEffect(() => {
    setTheme(readStoredTheme(typeof window === 'undefined' ? null : window.localStorage));
  }, []);

  const user = auth.user;
  const tier = readTier(user?.tier ?? null);
  const tierBadge = meTierBadge(tier);
  const username = user?.username ?? '';

  const applyChosenTheme = useCallback((next: ThemeName) => {
    setTheme(next);
    applyTheme(typeof document === 'undefined' ? null : document.documentElement, next);
    persistTheme(typeof window === 'undefined' ? null : window.localStorage, next);
  }, []);

  const closePasswordDialog = useCallback(() => {
    setPasswordOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setFormError(null);
    password.reset();
  }, [password]);

  const submitPassword = useCallback(async () => {
    const currentProblem = currentPassword.length === 0 ? ME_PASSWORD_CURRENT_REQUIRED : null;
    const newProblem = validatePasswordInput(newPassword, { mode: 'register', username });
    const confirmProblem = newPassword === confirmPassword ? null : ME_PASSWORD_CONFIRM_MISMATCH;
    const problem = currentProblem ?? newProblem ?? confirmProblem;
    setFormError(problem);
    if (problem !== null) return;

    const done = await password.run(() => changePassword({ currentPassword, newPassword }));
    // `changePassword` resolves `void`, so only `null` means the server refused.
    if (done === null) return;
    closePasswordDialog();
    // The server revokes every other device, so the device list must be re-read.
    sessions.refresh();
    toast.push({
      title: ME_PASSWORD_SUCCESS_TITLE,
      description: ME_PASSWORD_SUCCESS_DESCRIPTION,
      tone: 'success',
    });
  }, [
    closePasswordDialog,
    confirmPassword,
    currentPassword,
    newPassword,
    password,
    sessions,
    toast,
    username,
  ]);

  const confirmRevoke = useCallback(async () => {
    const target = revokeTarget;
    if (!target) return;
    setPendingSessionId(target.id);
    const done = await revoke.run(() => revokeMySession(target.id));
    setPendingSessionId(null);
    if (done === null) return;
    setRevokeTarget(null);
    sessions.refresh();
    toast.push({
      title: ME_SESSION_REVOKE_SUCCESS_TITLE,
      description: isCurrentSession(target)
        ? 'This device is signed out. Sign in again to keep working.'
        : `${sessionDeviceLabel(target)} can no longer use this account.`,
      tone: 'success',
    });
    // Revoking the current session invalidates this cookie: re-read the truth so the
    // shell returns to the guest view instead of showing a dead session.
    if (isCurrentSession(target)) await auth.refresh();
  }, [auth, revoke, revokeTarget, sessions, toast]);

  const passwordFailure = password.error ? describePasswordFailure(password.error) : null;
  const revokeFailure = revoke.error ? describeMeFailure(revoke.error) : null;
  const formMessage = formError ?? passwordFailure;

  const revokeDescription = revokeTarget ? (
    <>
      {isCurrentSession(revokeTarget) ? (
        <>
          This is the device you are using. Its session row is revoked immediately and you are
          returned to the sign-in dialog.
        </>
      ) : (
        <>
          {sessionDeviceLabel(revokeTarget)} will be signed out on its next request. The record
          stays in <span className="mono text-text">user_sessions</span> as a revoked row.
        </>
      )}
    </>
  ) : null;

  return (
    <div className="space-y-4">
      <div>
        <p className="label-caps">Account</p>
        <h2 className="mt-1 text-xl font-semibold leading-7 text-text">{ME_ACCOUNT_TITLE}</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
          Your own account: the password, the devices it is signed in on and the console theme.
          Instance configuration stays with an administrator.
        </p>
      </div>

      <Card>
        <CardTitle
          eyebrow="Identity"
          description="Read-only: only an administrator can change these."
        >
          <span className="inline-flex items-center gap-1.5">
            <UserRound size={14} aria-hidden="true" className="text-brand" />
            {user?.displayName ?? username}
          </span>
        </CardTitle>
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
            <dt className="label-caps">Username</dt>
            <dd className="mono mt-1 truncate text-sm text-text" title={username}>
              {username}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
            <dt className="label-caps">Role</dt>
            <dd className="mt-1 text-sm text-text">{user ? roleLabel(user.role) : '—'}</dd>
          </div>
          <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
            <dt className="label-caps">Plan</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge tone={tierBadge.tone}>{tierBadge.label}</Badge>
              <span className="text-[11px] leading-4 text-muted">{tierSummary(tier)}</span>
            </dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardTitle
          eyebrow="Password"
          description="Changing it signs out every other device and keeps this one signed in."
        >
          <span className="inline-flex items-center gap-1.5">
            <KeyRound size={14} aria-hidden="true" className="text-brand" />
            Credentials
          </span>
        </CardTitle>
        <div
          className={
            'mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border ' +
            'border-border bg-surface-2 px-3 py-2'
          }
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-text">Account password</p>
            <p className="mt-0.5 text-xs leading-5 text-muted">
              Sent to <span className="mono text-text">POST /api/auth/password</span> with your
              current password; the server re-verifies it before storing the new one.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              password.reset();
              setFormError(null);
              setPasswordOpen(true);
            }}
            leftIcon={<ShieldCheck size={13} aria-hidden="true" />}
          >
            Change password
          </Button>
        </div>
      </Card>

      <MeSessionsView
        sessions={sessions.data}
        loading={sessions.loading}
        fetching={sessions.fetching}
        error={sessions.error}
        pendingSessionId={pendingSessionId}
        onRetry={sessions.refresh}
        onRevoke={(session) => {
          revoke.reset();
          setRevokeTarget(session);
        }}
      />

      <MeThemeView theme={theme} onChange={applyChosenTheme} />

      <p className="text-[11px] leading-4 text-muted">
        Looking for your API keys? They live on{' '}
        <Link href="/console/my-keys" className="text-brand hover:underline">
          My credentials
        </Link>
        . Registration and deployment settings are instance-wide and administrator-only.
      </p>

      <Modal
        open={passwordOpen}
        onClose={closePasswordDialog}
        title={ME_PASSWORD_DIALOG_TITLE}
        description={ME_PASSWORD_DIALOG_DESCRIPTION}
        size="sm"
        busy={password.pending}
        error={formMessage}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={closePasswordDialog}
              disabled={password.pending}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void submitPassword();
              }}
              loading={password.pending}
              loadingLabel="Saving"
            >
              Change password
            </Button>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitPassword();
          }}
          noValidate
          className="space-y-3"
        >
          <Field label={ME_PASSWORD_CURRENT_LABEL} required hint="The password you signed in with.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                aria-describedby={describedBy}
                invalid={formError === ME_PASSWORD_CURRENT_REQUIRED}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  setFormError(null);
                  password.reset();
                }}
                disabled={password.pending}
              />
            )}
          </Field>
          <Field
            label={ME_PASSWORD_NEW_LABEL}
            required
            hint="At least 8 characters, with a letter and a digit, and no part of your username."
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                value={newPassword}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setFormError(null);
                  password.reset();
                }}
                disabled={password.pending}
              />
            )}
          </Field>
          <Field label={ME_PASSWORD_CONFIRM_LABEL} required>
            {({ id, describedBy }) => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                aria-describedby={describedBy}
                invalid={formError === ME_PASSWORD_CONFIRM_MISMATCH}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setFormError(null);
                  password.reset();
                }}
                disabled={password.pending}
              />
            )}
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={revokeTarget !== null}
        title={
          revokeTarget && isCurrentSession(revokeTarget)
            ? ME_SESSION_REVOKE_CURRENT_TITLE
            : ME_SESSION_REVOKE_TITLE
        }
        description={revokeDescription}
        confirmLabel="Sign out this device"
        destructive
        busy={revoke.pending}
        error={revokeFailure}
        onCancel={() => {
          setRevokeTarget(null);
          revoke.reset();
        }}
        onConfirm={() => {
          void confirmRevoke();
        }}
      />
    </div>
  );
}
