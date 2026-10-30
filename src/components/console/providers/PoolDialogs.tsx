'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import {
  LAST_KEY_WARNING,
  countKeys,
  describeBulkDelete,
  describeDeleteOne,
  describeSequentialWarning,
} from '@/components/console/credential-copy';
import { CredentialFormDialog } from '@/components/console/providers/CredentialFormDialog';
import { ImportKeysDialog } from '@/components/console/providers/ImportKeysDialog';
import { deleteGuardPhrase } from '@/components/console/providers/deferred-delete';
import { ExpiryDialog } from '@/components/console/providers/ExpiryDialog';
import { wouldEmptyPool } from '@/components/console/providers/pool-selection';
import type { CredentialActions } from '@/components/console/providers/use-credential-actions';
import type { CredentialPool } from '@/components/console/providers/use-credential-pool';
import type { TestRunner } from '@/components/console/providers/use-test-runner';
import type { CredentialPublic } from '@/components/console/types';

/** A pending destructive choice: remove keys, or switch off the last active ones. */
export type PoolConfirm =
  | {
      kind: 'delete';
      ids: readonly string[];
      label: string | null;
      /** The selection is a whole filter: never deferred, always typed. */
      filterWide: boolean;
      /** Small enough for the Undo window; the dialog is only the last-key warning. */
      defer: boolean;
    }
  | { kind: 'disable'; ids: readonly string[] };

export interface PoolDialogsProps {
  providerId: string;
  pool: CredentialPool;
  actions: CredentialActions;
  runner: TestRunner;
  formTarget: CredentialPublic | 'create' | null;
  onFormClose: () => void;
  importOpen: boolean;
  onImportClose: () => void;
  expiryOpen: boolean;
  onExpiryClose: () => void;
  confirm: PoolConfirm | null;
  onConfirmClose: () => void;
}

function Warning({ show }: { show: boolean }): ReactNode {
  return show ? (
    <p className="mt-2 text-sm leading-6 text-warning" role="note">
      {LAST_KEY_WARNING}
    </p>
  ) : null;
}

/** Delete one key or a selection; warns when it would leave no enabled key. */
function DeleteConfirm({
  confirm,
  pool,
  actions,
  onClose,
}: Pick<PoolDialogsProps, 'pool' | 'actions'> & {
  confirm: Extract<PoolConfirm, { kind: 'delete' }>;
  onClose: () => void;
}): ReactNode {
  const { ids } = confirm;
  const empties = wouldEmptyPool(pool.state.summary.enabled, pool.state.items, ids);
  const phrase = confirm.defer ? undefined : deleteGuardPhrase(ids.length, confirm.filterWide);
  return (
    <ConfirmDialog
      open
      destructive
      requireText={phrase}
      title={ids.length === 1 ? 'Delete this key?' : `Delete ${countKeys(ids.length)}?`}
      description={
        <>
          <p>{confirm.label ? describeDeleteOne(confirm.label) : describeBulkDelete(ids.length)}</p>
          <Warning show={empties} />
        </>
      }
      confirmLabel={ids.length === 1 ? 'Delete key' : `Delete ${countKeys(ids.length)}`}
      busy={actions.mutation.pending}
      error={actions.mutation.error?.message ?? null}
      onCancel={onClose}
      onConfirm={() => {
        if (confirm.defer) {
          const rows = pool.state.items.filter((item) => ids.includes(item.id));
          onClose();
          actions.deferDelete(rows);
          return;
        }
        void actions.deleteKeys(ids).then((done) => {
          if (done) onClose();
        });
      }}
    />
  );
}

/** Switching off the last active keys stops the provider, so it asks first. */
function DisableConfirm({
  confirm,
  actions,
  onClose,
}: Pick<PoolDialogsProps, 'actions'> & {
  confirm: Extract<PoolConfirm, { kind: 'disable' }>;
  onClose: () => void;
}): ReactNode {
  return (
    <ConfirmDialog
      open
      title={`Disable ${countKeys(confirm.ids.length)}?`}
      description={
        <>
          <p>Disabled keys are kept but never used for traffic.</p>
          <Warning show />
        </>
      }
      confirmLabel="Disable keys"
      onCancel={onClose}
      onConfirm={() => {
        onClose();
        void actions.runBulk('disable', confirm.ids);
      }}
    />
  );
}

/** One-by-one runs over 100 keys can take minutes; offer to run them all at once instead. */
function SequentialPrompt({ runner }: { runner: TestRunner }): ReactNode {
  const ids = runner.prompt;
  return (
    <Modal
      open={ids !== null}
      size="sm"
      title="This will take a while"
      description={ids ? describeSequentialWarning(ids.length) : undefined}
      onClose={() => {
        runner.answerPrompt('cancel');
      }}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={() => runner.answerPrompt('cancel')}>
            Cancel
          </Button>
          <Button variant="secondary" size="sm" onClick={() => runner.answerPrompt('parallel')}>
            Run at once
          </Button>
          <Button variant="primary" size="sm" onClick={() => runner.answerPrompt('sequential')}>
            Run one by one
          </Button>
        </>
      }
    >
      <p className="text-sm leading-6 text-muted">
        Running at once uses {runner.concurrency} requests at a time and is much faster, but a
        burst can trip a provider&apos;s rate limits.
      </p>
    </Modal>
  );
}

/** Every dialog the key workbench can open. */
export function PoolDialogs(props: PoolDialogsProps): ReactNode {
  const { pool, actions, runner, confirm } = props;
  return (
    <>
      <CredentialFormDialog
        providerId={props.providerId}
        target={props.formTarget}
        onClose={props.onFormClose}
        onSaved={(credential, created) => {
          props.onFormClose();
          pool.patch([credential]);
          if (created) pool.reload();
          else void pool.refreshSummary();
        }}
      />
      <ImportKeysDialog
        open={props.importOpen}
        providerId={props.providerId}
        poolSize={pool.state.summary.total}
        onClose={props.onImportClose}
        onImported={pool.reload}
        onTestImported={(ids) => {
          runner.testIds(ids);
        }}
      />
      <ExpiryDialog
        open={props.expiryOpen}
        count={pool.selected.size}
        onClose={props.onExpiryClose}
        onSubmit={(expiresAt) => {
          props.onExpiryClose();
          void actions.runBulk(
            expiresAt === null ? 'clear-expiry' : 'set-expiry',
            [...pool.selected],
            expiresAt ?? undefined,
          );
        }}
      />
      {confirm?.kind === 'delete' ? (
        <DeleteConfirm
          confirm={confirm}
          pool={pool}
          actions={actions}
          onClose={props.onConfirmClose}
        />
      ) : null}
      {confirm?.kind === 'disable' ? (
        <DisableConfirm confirm={confirm} actions={actions} onClose={props.onConfirmClose} />
      ) : null}
      <SequentialPrompt runner={runner} />
    </>
  );
}
