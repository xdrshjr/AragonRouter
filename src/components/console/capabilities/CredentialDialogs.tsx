'use client';

import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { ApiError, bulkCapabilityCredentials } from '@/components/console/api';
import type { CredentialDto } from '@/components/console/capability-types';
import { describeFailure } from '@/components/console/capabilities/capability-copy';
import { buildClearFailedRequest } from '@/components/console/capabilities/credential-form';
import { useI18n } from '@/i18n/LocaleProvider';

/** What deleting one key means: at once, and for good. */
export function DeleteCredentialNotice({ label }: { label: string }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <p>{t('capability.credential.deleteBody', { label })}</p>
      <p className="font-medium text-text">{t('capability.credential.deleteIrreversible')}</p>
    </div>
  );
}

export interface DeleteCredentialDialogProps {
  credential: CredentialDto | null;
  isBusy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The confirmation before a key is deleted: irreversible, no recycle bin. */
export function DeleteCredentialDialog({
  credential,
  isBusy,
  onConfirm,
  onCancel,
}: DeleteCredentialDialogProps): ReactNode {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      open={credential !== null}
      title={t('capability.credential.deleteTitle')}
      description={<DeleteCredentialNotice label={credential?.label ?? ''} />}
      confirmLabel={t('capability.credential.deleteConfirm')}
      destructive
      busy={isBusy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/** What "clear failed keys" is about to do, with the number it will send back. */
export function ClearFailedNotice({ count }: { count: number }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <p className="font-medium text-text">{t('capability.credential.clearBody', { count })}</p>
      <p>{t('capability.credential.deleteIrreversible')}</p>
    </div>
  );
}

export interface ClearFailedDialogProps {
  open: boolean;
  providerId: string;
  /** The failed keys the administrator is looking at; sent back as `expectedCount`. */
  count: number;
  onClose: () => void;
  /** Refetch the pool: after a delete, and after the count turned out to be stale. */
  onChanged: () => void;
}

/**
 * Delete every failed key of an upstream in one click, safely: the dialog states how many keys
 * it will delete and sends that number as `expectedCount`. If the pool changed in the meantime
 * the server refuses (409 `scope_changed`) and the dialog reports the new count instead of
 * deleting something nobody looked at.
 */
export function ClearFailedDialog({
  open,
  providerId,
  count,
  onClose,
  onChanged,
}: ClearFailedDialogProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [isBusy, setIsBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    setIsBusy(true);
    setFailure(null);
    try {
      const result = await bulkCapabilityCredentials(providerId, buildClearFailedRequest(count));
      toast.push({
        title: t('capability.credential.cleared', { count: result.affected }),
        tone: 'success',
      });
      onChanged();
      onClose();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'scope_changed') {
        setFailure(t('capability.credential.clearChanged', { actual: cause.actual ?? 0 }));
        onChanged();
      } else {
        setFailure(describeFailure(t, cause, 'capability.credential.bulkFailed'));
      }
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title={t('capability.credential.clearTitle')}
      description={<ClearFailedNotice count={count} />}
      confirmLabel={t('capability.credential.clearConfirm', { count })}
      destructive
      busy={isBusy}
      error={failure}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={() => {
        setFailure(null);
        onClose();
      }}
    />
  );
}
