'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { KeySquare, Plus, ShieldOff, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { CopyButton } from '@/components/ui/CopyButton';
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
import { GuestMask } from '@/components/auth/AccessMasks';
import { useAuth } from '@/components/auth/auth-context';
import { useAdminQuery, useAsyncAction } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';
import {
  createMyKey,
  describeApiFailure,
  isAbortError,
  isUnauthorized,
  listMyKeys,
  revokeMyKey,
} from '@/components/console/api';
import { formatDateTime } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import { validateKeyName } from '@/components/console/validation';
import { readTier, tierLabel, tierSummary, tierTone } from '@/components/console/users/user-copy';
import type { ApiKeyCreated, ApiKeyPublic } from '@/components/console/types';

/** Copy for a list request that never reached the server, or reached it and failed. */
const LIST_FAILURE_MESSAGE = 'Your credentials could not be loaded.';

/** The one-time plaintext reveal: monospace, scrolls sideways instead of wrapping a key. */
const REVEAL_KEY_CLASS =
  'mono flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-border-strong ' +
  'bg-surface-2 px-2.5 py-2 text-xs text-text';

/** The "store this now" warning under the reveal, in the shared warning token pair. */
const REVEAL_WARNING_CLASS =
  'rounded-md border border-warning/40 bg-[color:var(--warning-soft)] ' +
  'px-2.5 py-2 text-[11px] leading-4 text-text';

/**
 * `/console/my-keys` (C-ME-KEYS-WIRE).
 *
 * The account's own client keys. A guest gets the shell's sign-in mask (the shell
 * already answers with it; repeating it here keeps the page honest if it is ever mounted
 * elsewhere), and every request goes to `/api/me/keys/**`, which is scoped to the caller
 * server-side - this panel cannot see anybody else's key even if it tried.
 *
 * The plaintext key exists exactly once, in the `POST /api/me/keys` response, so the
 * reveal dialog is the only place it is rendered and it stays open until the operator
 * explicitly dismisses it.
 */
export function MyKeysPanel(): ReactNode {
  const auth = useAuth();

  if (auth.status === 'loading') {
    return <LoadingBlock label="Checking your session" />;
  }
  if (auth.user === null) {
    return <GuestMask onSignIn={() => auth.openLogin('login')} />;
  }
  return <MyKeysAccountPanel />;
}

/** The signed-in view: the list, the create dialog, the one-time reveal and revoke. */
function MyKeysAccountPanel(): ReactNode {
  const auth = useAuth();
  const toast = useToast();
  const keys = useAdminQuery(listMyKeys, []);
  const action = useAsyncAction();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyPublic | null>(null);

  useSessionExpiryRedirect(keys.error);
  // Mutations go through `useAsyncAction`, so the list error covers only half of the 401
  // paths; the transport already raises the global signal for either, and this keeps the
  // panel self-sufficient when it is rendered without the shell.
  useSessionExpiryRedirect(action.error);

  const rows = keys.data ?? [];
  const activeCount = useMemo(() => rows.filter((row) => row.revokedAt === null).length, [rows]);
  const tier = readTier(auth.user?.tier ?? null);

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    setName('');
    setNameError(null);
    action.reset();
  }, [action]);

  const submitCreate = useCallback(async () => {
    const problem = validateKeyName(name);
    if (problem) {
      setNameError(problem);
      return;
    }
    const result = await action.run(() => createMyKey(name.trim()));
    if (!result) return;
    setCreated(result);
    setCreateOpen(false);
    setName('');
    setNameError(null);
    keys.refresh();
    toast.push({
      title: 'Credential created',
      description: `"${result.name}" is ready to use.`,
      tone: 'success',
    });
  }, [action, keys, name, toast]);

  const confirmRevoke = useCallback(async () => {
    const target = revokeTarget;
    if (!target) return;
    const result = await action.run(() => revokeMyKey(target.id));
    if (result === null) return;
    setRevokeTarget(null);
    keys.refresh();
    toast.push({
      title: 'Credential revoked',
      description: `"${target.name}" can no longer authenticate.`,
      tone: 'success',
    });
  }, [action, keys, revokeTarget, toast]);

  const listFailure =
    keys.error !== null && !isUnauthorized(keys.error) ? keys.error : null;
  const actionFailure = action.error ? describeApiFailure(action.error) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-caps">My credentials</p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-text">Your client keys</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">
            Send a key as <span className="mono text-text">x-api-key</span> or{' '}
            <span className="mono text-text">Authorization: Bearer</span>. A key only reaches the
            models your tier is granted; the relay answers{' '}
            <span className="mono text-text">403</span> for anything else.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={tierTone(tier)}>{tierLabel(tier)} tier</Badge>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              // Clear a failure left over from the last action so the create dialog never
              // opens showing a message about a different one.
              action.reset();
              setCreateOpen(true);
            }}
            leftIcon={<Plus size={14} aria-hidden="true" />}
          >
            Create credential
          </Button>
        </div>
      </div>

      <p className="text-[11px] leading-4 text-muted">
        Your tier: {tierSummary(tier)} Keys are bound to your account - an administrator can see
        and revoke them, and nobody else can.
      </p>

      {actionFailure ? (
        <div
          role="alert"
          className={
            'rounded-md border border-danger/40 bg-[color:var(--danger-soft)] px-3 py-2 ' +
            'text-xs leading-5 text-text'
          }
        >
          {actionFailure}
        </div>
      ) : null}

      <Card flush className="overflow-hidden">
        <div
          className={
            'flex flex-wrap items-center justify-between gap-2 border-b border-border p-4'
          }
        >
          <CardTitle
            eyebrow="Credentials"
            description={
              `${activeCount} active of ${rows.length} total. ` +
              'The prefix identifies a key without revealing it.'
            }
          >
            Issued credentials
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={keys.refresh}
            loading={keys.fetching}
            loadingLabel="Refreshing"
          >
            Refresh
          </Button>
        </div>

        {keys.loading ? (
          <LoadingBlock label="Loading your credentials" />
        ) : listFailure ? (
          <div className="p-4">
            <ErrorState
              compact
              title="Your credentials are unavailable"
              message={describeApiFailure(listFailure) || LIST_FAILURE_MESSAGE}
              action={
                <Button size="sm" variant="secondary" onClick={keys.refresh}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : (
          <CredentialsTable
            rows={rows}
            onRevoke={(row) => {
              action.reset();
              setRevokeTarget(row);
            }}
          />
        )}
      </Card>

      <p className="flex items-start gap-1.5 text-[11px] leading-4 text-muted">
        <TriangleAlert size={12} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
        Revoking is immediate: the relay rejects the key on the next request. The record stays in
        the list for audit purposes.
      </p>

      <Modal
        open={createOpen}
        onClose={closeCreate}
        title="Create a credential"
        description={
          'Name the client that will use this key. ' +
          'The key itself is shown once, right after creation.'
        }
        size="sm"
        busy={action.pending}
        error={actionFailure}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={closeCreate} disabled={action.pending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void submitCreate();
              }}
              loading={action.pending}
              loadingLabel="Creating"
            >
              Create credential
            </Button>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitCreate();
          }}
          noValidate
        >
          <Field
            label="Credential name"
            hint="Up to 64 characters. Shown only in this console."
            error={nameError}
            required
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setNameError(null);
                  action.reset();
                }}
                placeholder="Laptop CLI"
                autoComplete="off"
                autoFocus
                maxLength={80}
                invalid={nameError !== null}
                aria-describedby={describedBy}
                disabled={action.pending}
              />
            )}
          </Field>
        </form>
      </Modal>

      {/* The plaintext key is rendered here and nowhere else. */}
      <Modal
        open={created !== null}
        onClose={() => {
          setCreated(null);
        }}
        title="Copy this key now"
        description={
          'This is the only time the full key is displayed. ' +
          'It is stored as a SHA-256 hash and cannot be recovered.'
        }
        size="md"
        footer={
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setCreated(null);
            }}
          >
            I have saved the key
          </Button>
        }
      >
        {created ? (
          <div className="space-y-3">
            <div>
              <p className="label-caps mb-1">Credential</p>
              <div className="flex items-center gap-2">
                <code className={REVEAL_KEY_CLASS}>
                  {created.key}
                </code>
                <CopyButton
                  value={created.key}
                  label="Copy"
                  ariaLabel="Copy the new credential"
                  onResult={(ok) => {
                    toast.push(
                      ok
                        ? { title: 'Key copied to the clipboard', tone: 'success' }
                        : {
                            title: 'Copy failed',
                            description: 'Select the key and copy it manually.',
                            tone: 'warning',
                          },
                    );
                  }}
                />
              </div>
            </div>
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="label-caps">Name</dt>
              <dd className="text-text">{created.name}</dd>
              <dt className="label-caps">Prefix</dt>
              <dd className="mono text-text">{created.keyPrefix}…</dd>
              <dt className="label-caps">Created</dt>
              <dd className="text-text">{formatDateTime(created.createdAt)}</dd>
              <dt className="label-caps">Tier</dt>
              <dd className="text-text">{tierLabel(tier)}</dd>
            </dl>
            <p className={REVEAL_WARNING_CLASS}>
              Store it in the client&apos;s environment. If it leaks, revoke it here and create a
              new one.
            </p>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke this credential?"
        description={
          revokeTarget ? (
            <>
              Requests authenticated with{' '}
              <span className="mono text-text">{revokeTarget.keyPrefix}…</span> will fail with{' '}
              <span className="mono text-text">401</span> immediately. This cannot be undone.
            </>
          ) : null
        }
        confirmLabel="Revoke credential"
        destructive
        busy={action.pending}
        error={actionFailure}
        onCancel={() => {
          setRevokeTarget(null);
          action.reset();
        }}
        onConfirm={() => {
          void confirmRevoke();
        }}
      />
    </div>
  );
}

interface CredentialsTableProps {
  rows: readonly ApiKeyPublic[];
  onRevoke: (row: ApiKeyPublic) => void;
}

/** Name, prefix, creation and last use of each key; the plaintext is never in a row. */
function CredentialsTable({ rows, onRevoke }: CredentialsTableProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  return (
    <Table minWidth={760} caption="My credentials">
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Prefix</TableHead>
          <TableHead>Created</TableHead>
          <TableHead>Last used</TableHead>
          <TableHead>Status</TableHead>
          <TableHead align="right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableMessage colSpan={6}>
            <EmptyState
              compact
              icon={<KeySquare size={18} aria-hidden="true" />}
              title="No credentials yet"
              description={
                'Create one to let a client call /api/v1/messages or ' +
                "/api/v1/chat/completions with your account's tier."
              }
            />
          </TableMessage>
        ) : (
          rows.map((row) => {
            const revoked = row.revokedAt !== null;
            return (
              <TableRow key={row.id} hover>
                <TableCell className="max-w-[16rem]">
                  <span className="block truncate font-medium text-text" title={row.name}>
                    {row.name}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="mono text-xs text-muted">{row.keyPrefix}…</span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted" title={row.createdAt}>
                  {formatDateTime(row.createdAt)}
                </TableCell>
                <TableCell
                  className="whitespace-nowrap text-muted"
                  title={row.lastUsedAt ?? undefined}
                >
                  {row.lastUsedAt
                    ? formatRelativeIn(t, row.lastUsedAt, now)
                    : t('common.state.never')}
                </TableCell>
                <TableCell>
                  {revoked ? (
                    <Badge tone="danger" dot title={row.revokedAt ?? undefined}>
                      Revoked
                    </Badge>
                  ) : (
                    <Badge tone="success" dot>
                      Active
                    </Badge>
                  )}
                </TableCell>
                <TableCell align="right">
                  {revoked ? (
                    <span className="text-[11px] text-muted">—</span>
                  ) : (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => onRevoke(row)}
                      leftIcon={<ShieldOff size={13} aria-hidden="true" />}
                    >
                      Revoke
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}
